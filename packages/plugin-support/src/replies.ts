/**
 * Writing to people, one at a time or to a group. An action is recorded once, before it leaves,
 * so repeating a request never writes twice. When the outcome is unknown it is not sent again:
 * a person decides.
 */
import { localize, NotFoundError, sha256Hex } from "@quickben/core";
import {
  documentToText,
  hasLooseVariable,
  isEmptyDocument,
  renderEmail,
  variablesOf as namesIn,
} from "@quickben/plugin-templates/email";

import { ACTIONS, INCIDENTS } from "./collections";
import { meetDeadlines, startReview, undoAnswers, wroteAfter } from "./deadlines";
import { report, SupportError } from "./errors";
import { giveReplyCode, replyToOf } from "./inbox";
import { assertKnown, assertRead, assertReopens, invalid, takeIfFree } from "./incidents";
import { watched, withPixel } from "./opens";
import { clockOf, firstName, stateOf } from "./options";
import {
  all,
  atomic,
  changeIncident,
  first,
  LEAVING_MS,
  loadChange,
  lock,
  reopenIncident,
  SYSTEM,
  system,
} from "./store";
import { before, iso } from "./time";

import type { Channel, OutgoingMessage, SendResult } from "./channel";
import type {
  ActionContent,
  ActionRecord,
  Actor,
  Datum,
  IncidentRecord,
  StaffActor,
} from "./records";
import type { Change } from "./store";
import type { LocalizedText, Quickben } from "@quickben/core";
import type { MessageDocument, VariableValues } from "@quickben/plugin-templates/email";

const PARALLEL = 5;
const GROUP_LIMIT = 200;

export interface Reply {
  readonly channel: string;
  readonly subject?: string;
  readonly body: MessageDocument;
  /** Keys of the data the message asks for. */
  readonly requests?: readonly string[];
  /** Id of the saved reply it started from, to count its uses. */
  readonly reply?: string | null;
  /** The last message of the person that the screen showed. With a newer one it is not sent. */
  readonly wroteAt?: string | null;
}

function channelOf(qb: Quickben, id: string): Channel {
  const channel = stateOf(qb).channels.get(id);
  if (!channel) throw invalid("channel", `No channel "${id}"`);
  return channel;
}

export function stepLabel(
  qb: Quickben,
  { process, step }: Pick<IncidentRecord, "process" | "step">,
): LocalizedText | null {
  const definition = stateOf(qb).processes.get(process);
  return definition?.steps.find(({ id }) => id === step)?.label ?? null;
}

export function variablesOf(
  qb: Quickben,
  incident: IncidentRecord,
  sender: string,
): VariableValues {
  const { variables, brand } = stateOf(qb);
  const context = { step: localize(stepLabel(qb, incident) ?? "", brand.lang), sender };
  return Object.fromEntries(
    Object.entries(variables).flatMap(([key, { value, fallback }]) => {
      const known = incident.data[key]?.value ?? value(incident, context);
      if (known) return [[key, known]];
      return fallback === undefined ? [] : [[key, localize(fallback, brand.lang)]];
    }),
  );
}

function missingIn(qb: Quickben, incident: IncidentRecord, { subject = "", body }: Reply) {
  const values = variablesOf(qb, incident, "-");
  return namesIn(subject, body).filter((name) => values[name] === undefined);
}

function check(qb: Quickben, { subject, body, requests = [] }: Reply, { format }: Channel) {
  if (isEmptyDocument(body)) throw new SupportError("empty_message", "The message is empty");
  if (format === "email" && !subject?.trim()) {
    throw new SupportError("no_subject", "The email has no subject");
  }
  if (hasLooseVariable(subject ?? "", body)) {
    throw new SupportError("loose_variable", "A variable is typed as text, between {{ and }}");
  }
  const { data } = stateOf(qb);
  const unknown = requests.find((key) => !Object.hasOwn(data, key));
  if (unknown !== undefined) throw invalid("requests", `No datum "${unknown}"`);
}

function contentFor(
  qb: Quickben,
  incident: IncidentRecord,
  { subject = "", body, requests = [], reply = null }: Reply,
  { format }: Channel,
  sender: string,
): ActionContent {
  const values = variablesOf(qb, incident, sender);
  const source = { body, requests, reply };
  if (format === "text") return { ...source, text: documentToText(body, values) };
  const { subject: sentSubject, ...sent } = renderEmail(
    { subject, body },
    values,
    stateOf(qb).brand,
  );
  return { ...source, subject, sentSubject, ...sent };
}

const deliver = async (
  channel: Channel,
  { sentSubject: subject = "", html = "", text = "" }: ActionContent,
  delivery: Omit<OutgoingMessage, "subject" | "html" | "text">,
): Promise<SendResult> => channel.send({ ...delivery, subject, html, text });

/** What makes a request the same one. `ids` are the incidents of a group. */
async function hashOf(
  { channel, subject = "", body, requests = [], reply = null }: Reply,
  ids: readonly string[] = [],
): Promise<string> {
  const content = JSON.stringify([
    channel,
    subject,
    body,
    requests,
    reply,
    ids.toSorted((a, b) => a.localeCompare(b)),
  ]);
  return sha256Hex(new TextEncoder().encode(content));
}

function assertSame({ content }: ActionRecord, request: string): void {
  if (content.request !== request) {
    throw new SupportError("request_changed", "This request already has another message");
  }
}

interface Request {
  readonly key: string;
  readonly hash: string;
  readonly batch?: string;
}

/** Record the message as leaving, or return the one the same request already made. */
async function record(
  qb: Quickben,
  id: string,
  reply: Reply,
  actor: StaffActor,
  { key, hash, batch }: Request,
): Promise<{ readonly action: ActionRecord; readonly incident: IncidentRecord | null }> {
  return atomic(qb, async (tx) => {
    const known = await first<ActionRecord>(tx, ACTIONS, { key: { eq: key } });
    if (known) {
      assertSame(known, hash);
      return { action: known, incident: null };
    }
    const change = await loadChange(tx, id);
    if (change.incident.status === "resolved") {
      if (batch) throw new SupportError("resolved", "The incident is closed");
      await assertReopens(change);
    }
    if (batch || reply.wroteAt !== undefined) assertRead(change, reply.wroteAt);
    const missing = missingIn(qb, change.incident, reply);
    if (missing.length > 0) {
      throw new SupportError("incomplete", `No value for ${missing.join(", ")}`, { missing });
    }
    const channel = channelOf(qb, reply.channel);
    const reachable = await channel.availability(change.incident, tx);
    if (!reachable.available) {
      throw new SupportError("no_recipient", localize(reachable.reason), {
        text: reachable.reason,
      });
    }
    if (channel.format === "email") giveReplyCode(change);
    const content = contentFor(qb, change.incident, reply, channel, actor.name);
    const doc = await tx.create(
      ACTIONS,
      {
        key,
        incident: id,
        type: channel.id,
        state: "sending",
        batch: batch ?? null,
        author: "staff",
        authorId: actor.id,
        authorName: actor.name,
        approvedBy: actor.id,
        recipient: reachable.address,
        content: { ...content, request: hash },
        startedAt: iso(new Date()),
      },
      system,
    );
    const action = doc as unknown as ActionRecord;
    // Its key makes the change unique: nobody closes or erases the case at the same time. The
    // history does not show it.
    change.log(actor, "sending", { data: { action: action.id } });
    const incident = await change.save();
    await clearDraft(tx, id, actor.id);
    return { action, incident };
  });
}

/** Writing to someone opens their case again. */
async function openForReply(change: Change, actor: StaffActor, now: Date): Promise<void> {
  if (change.incident.status !== "resolved") return;
  try {
    reopenIncident(change, { cause: await assertReopens(change), actor, now });
  } catch (error) {
    // Another case took its place while the message was leaving.
    if (!(error instanceof SupportError)) throw error;
  }
}

function waitForAnswer(
  change: Change,
  { content: { requests = [], reply }, startedAt }: ActionRecord,
  actor: StaffActor,
  now: Date,
): void {
  const { incident, qb } = change;
  if (reply) change.set({ usedReplies: [...new Set([...incident.usedReplies, reply])] });
  if (incident.status === "resolved") return;
  const asked = requests.map((key): [string, Datum] => [
    key,
    { ...incident.data[key], requestedAt: iso(now) },
  ]);
  // They wrote again while this message was leaving.
  const isBehind = wroteAfter(incident.deadlines, startedAt);
  const met = meetDeadlines(incident.deadlines, now, [
    "firstResponse",
    ...(isBehind ? [] : ["response" as const]),
  ]);
  change.set({
    ...(isBehind
      ? { deadlines: met }
      : { status: "waiting", deadlines: startReview(met, now, clockOf(qb)) }),
    data: { ...incident.data, ...Object.fromEntries(asked) },
    ...takeIfFree(change, actor),
  });
}

/** What the history says of a message. */
const messageData = ({
  type: channel,
  content: { sentSubject: subject },
  batch,
}: ActionRecord) => ({
  channel,
  ...(subject ? { subject } : {}),
  ...(batch ? { batch } : {}),
});

/** Nobody knows whether it left. It is not sent again: a person decides. */
async function loseTrack(change: Change, action: ActionRecord, actor: Actor, now: Date) {
  const content = { ...action.content, unknown: true };
  const saved = await change.qb.update(
    ACTIONS,
    action.id,
    { state: "failed", finishedAt: iso(now), content },
    system,
  );
  change.set({ undelivered: null });
  change.log(actor, "send_failed", {
    body: content.text ?? "",
    data: { ...messageData(action), unknown: true },
    at: now,
  });
  return saved as unknown as ActionRecord;
}

async function saveResult(
  change: Change,
  action: ActionRecord,
  result: SendResult,
  actor: StaffActor,
  now: Date,
) {
  const { content } = action;
  const isSent = result.status === "sent";
  const redirect = isSent && result.redirectedTo ? { redirectedTo: result.redirectedTo } : {};
  const bounced = !isSent && result.retryable !== true;
  const error = isSent ? null : result.error;
  const saved = await change.qb.update(
    ACTIONS,
    action.id,
    {
      state: isSent ? "sent" : "failed",
      providerId: isSent ? (result.id ?? null) : null,
      error,
      finishedAt: iso(now),
      content: { ...content, ...redirect, ...(bounced ? { bounced } : {}) },
    },
    system,
  );
  if (isSent) await openForReply(change, actor, now);
  change.set({ undelivered: isSent ? null : action.type });
  // At another address, whoever opens it is not the person of the case.
  const pixel = isSent && !result.redirectedTo ? watched(change.qb, action) : null;
  change.log(actor, isSent ? "sent" : "send_failed", {
    body: content.text ?? "",
    data: {
      ...messageData(action),
      ...redirect,
      ...(error ? { error, bounced } : {}),
      ...pixel?.data,
    },
    at: now,
    ...(pixel ? { source: pixel.source } : {}),
  });
  if (isSent) waitForAnswer(change, action, actor, now);
  return saved as unknown as ActionRecord;
}

async function finish(
  qb: Quickben,
  action: ActionRecord,
  result: SendResult | null,
  actor: StaffActor,
): Promise<ActionRecord> {
  return changeIncident(qb, action.incident, async (change) => {
    // The person may have been erased while the message was leaving.
    const current = await first<ActionRecord>(change.qb, ACTIONS, { id: { eq: action.id } });
    if (!current) return action;
    const now = new Date();
    return result
      ? saveResult(change, action, result, actor, now)
      : loseTrack(change, action, actor, now);
  });
}

/** Record a message and send it, or tell what happened with it before. */
async function send(
  qb: Quickben,
  id: string,
  reply: Reply,
  actor: StaffActor,
  request: Request,
): Promise<ActionRecord> {
  const { action, incident } = await record(qb, id, reply, actor, request);
  if (!incident) return action;
  let result: SendResult | null = null;
  try {
    result = await deliver(channelOf(qb, action.type), withPixel(qb, action), {
      to: action.recipient ?? "",
      idempotencyKey: `support-${action.id}`,
      incident,
      user: { id: actor.id },
      qb,
      ...replyToOf(qb, incident),
    });
  } catch (error) {
    report(`no answer for the message ${action.id}`, error);
  }
  try {
    return await finish(qb, action, result, actor);
  } catch (error) {
    // It stays as leaving, and a run settles it. An error here would ask for another message.
    report(`the outcome of the message ${action.id} was not saved`, error);
    return action;
  }
}

export const outcomes = ["sent", "failed", "unknown"] as const;

export function outcomeOf({ state, content }: ActionRecord): (typeof outcomes)[number] {
  if (state === "sent") return "sent";
  return state === "failed" && !content.unknown ? "failed" : "unknown";
}

/** Write to the person of an incident. Repeating `requestKey` does not write twice. */
export async function sendReply(
  qb: Quickben,
  id: string,
  reply: Reply,
  requestKey: string,
  actor: StaffActor,
): Promise<ActionRecord> {
  check(qb, reply, channelOf(qb, reply.channel));
  const hash = await hashOf(reply);
  return send(qb, id, reply, actor, { key: `${id}:${requestKey}`, hash });
}

export const exclusions = [
  "resolved",
  "wrote",
  "unreachable",
  "bounced",
  "incomplete",
  "repeated",
] as const;
export type Exclusion = (typeof exclusions)[number];

async function bouncedIn(qb: Quickben, addresses: readonly string[]): Promise<Set<string>> {
  const last = await all<ActionRecord>(qb, ACTIONS, {
    where: { recipient: { in: [...addresses] }, state: { in: ["sent", "failed"] } },
    sort: "finishedAt",
  });
  const byAddress = new Map(last.map(({ recipient, content }) => [recipient, content.bounced]));
  return new Set(addresses.filter((address) => byAddress.get(address) === true));
}

/** `written` are the addresses that already have this message. */
async function groupRecipients(
  qb: Quickben,
  ids: readonly string[],
  reply: Reply,
  written: readonly (string | null)[] = [],
) {
  const channel = channelOf(qb, reply.channel);
  const found = await all<IncidentRecord>(qb, INCIDENTS, { where: { id: { in: [...ids] } } });
  const byId = new Map(found.map((row) => [row.id, row]));
  const rows = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  const reachable = await Promise.all(rows.map(async (row) => channel.availability(row, qb)));
  const addressOf = (index: number) => {
    const state = reachable[index];
    return state?.available ? state.address : null;
  };
  const bounced = await bouncedIn(
    qb,
    rows.flatMap((_, index) => addressOf(index) ?? []),
  );
  const seen = new Set(written);
  const recipients: IncidentRecord[] = [];
  const excluded: (Pick<IncidentRecord, "id" | "number" | "name"> & {
    reason: Exclusion;
    missing: string[];
  })[] = [];
  for (const [index, row] of rows.entries()) {
    const address = addressOf(index);
    const missing = missingIn(qb, row, reply);
    const reason = ((): Exclusion | null => {
      if (row.status === "resolved") return "resolved";
      if (wroteAfter(row.deadlines)) return "wrote";
      if (address === null) return "unreachable";
      if (bounced.has(address)) return "bounced";
      if (missing.length > 0) return "incomplete";
      return seen.has(address) ? "repeated" : null;
    })();
    if (reason) {
      excluded.push({ id: row.id, number: row.number, name: row.name, reason, missing });
    } else {
      if (address) seen.add(address);
      recipients.push(row);
    }
  }
  return { rows, recipients, excluded };
}

/**
 * The message as `sample`, or the first person, gets it, and who else does. `sender` is the name
 * of who writes.
 */
export async function previewReply(
  qb: Quickben,
  ids: readonly string[],
  { sample: chosen, ...reply }: Reply & { readonly sample?: string },
  sender = "",
) {
  const { rows, recipients, excluded } = await groupRecipients(qb, ids, reply);
  const sample = rows.find(({ id }) => id === chosen) ?? recipients[0] ?? rows[0];
  const rendered = sample && contentFor(qb, sample, reply, channelOf(qb, reply.channel), sender);
  return {
    recipients: recipients.map(({ id, number, name, email }) => ({ id, number, name, email })),
    excluded,
    sample: rendered
      ? {
          name: firstName(sample) || (sample.email ?? ""),
          subject: rendered.sentSubject ?? "",
          html: rendered.html ?? "",
          text: rendered.text ?? "",
        }
      : null,
  };
}

/** Send a message to the person who writes it, as the person of `incident` would get it. */
export async function sendTest(
  qb: Quickben,
  id: string,
  reply: Reply,
  { to, ...actor }: StaffActor & { readonly to: string },
): Promise<SendResult> {
  const channel = channelOf(qb, reply.channel);
  if (channel.format !== "email") throw invalid("channel", "Only emails can be tested");
  check(qb, reply, channel);
  const incident = (await qb.findById(INCIDENTS, id, {}, system)) as unknown as IncidentRecord;
  return deliver(channel, contentFor(qb, incident, reply, channel, actor.name), {
    to,
    idempotencyKey: `support-test-${crypto.randomUUID()}`,
    incident,
    user: { id: actor.id },
    qb,
  });
}

/** The last message, while it did not arrive or nobody knows whether it did. */
export async function readFailed(qb: Quickben, { id, openedAt }: IncidentRecord) {
  const [last] = await all<ActionRecord>(qb, ACTIONS, {
    where: { incident: { eq: id }, startedAt: { gte: openedAt } },
    sort: "-startedAt",
    limit: 1,
  });
  if (!last?.content.body || last.state === "sent") return null;
  const { type: channel, content, error, recipient } = last;
  return {
    channel,
    subject: content.subject ?? "",
    body: last.content.body,
    reply: content.reply ?? null,
    requests: [...(content.requests ?? [])],
    recipient,
    error,
    bounced: content.bounced ?? false,
    unknown: outcomeOf(last) === "unknown",
  };
}

/** What a provider says of a message that it took and did not deliver. */
export interface Undelivered {
  /** Id of the channel. */
  readonly channel: string;
  /** The id that `send` returned. */
  readonly id: string;
  readonly error: string;
}

/**
 * Say that a message did not arrive, when the provider tells it after `send`. `false` when support
 * did not send it, or already knows.
 */
export async function reportUndelivered(
  qb: Quickben,
  { channel, id, error }: Undelivered,
): Promise<boolean> {
  const where = { providerId: { eq: id }, type: { eq: channel }, state: { eq: "sent" } };
  const sent = await first<ActionRecord>(qb, ACTIONS, where);
  if (!sent) return false;
  return changeIncident(qb, sent.incident, async (change) => {
    const action = await first<ActionRecord>(change.qb, ACTIONS, where);
    if (!action) return false;
    const { incident } = change;
    const content = { ...action.content, bounced: true };
    const fields = { state: "failed", error, content } as const;
    await change.qb.update(ACTIONS, action.id, fields, system);
    const { author: kind, authorId, authorName: name } = action;
    change.log({ kind, id: authorId, name }, "send_failed", {
      body: content.text ?? "",
      data: { ...messageData(action), error, bounced: true },
    });
    if (!(await readFailed(change.qb, incident))) return true;
    change.set({ undelivered: channel });
    if (incident.status === "resolved") return true;
    const failed = await all<ActionRecord>(change.qb, ACTIONS, {
      where: { incident: { eq: incident.id }, state: { eq: "failed" } },
    });
    change.set({
      status: incident.status === "waiting" ? "in_progress" : incident.status,
      deadlines: undoAnswers(incident.deadlines, failed),
    });
    return true;
  });
}

/** `pending`: it did not leave, and the same request sends it. */
export const groupOutcomes = [...outcomes, "pending", "left_out"] as const;

export interface PersonOutcome {
  readonly incident: string;
  readonly state: (typeof groupOutcomes)[number];
  readonly error: string | null;
}

const personOf = (action: ActionRecord): PersonOutcome => ({
  incident: action.incident,
  state: outcomeOf(action),
  error: action.error,
});

export interface GroupReply extends Reply {
  /** Id of the request. Repeating it writes only to the people it did not reach yet. */
  readonly batch: string;
  /** How many people the sender was shown. */
  readonly confirmedRecipients: number;
}

/** Write the same message to the people of several incidents, each on their own. */
export async function sendGroupReply(
  qb: Quickben,
  ids: readonly string[],
  { batch, confirmedRecipients, ...reply }: GroupReply,
  actor: StaffActor,
): Promise<{ readonly batch: string; readonly people: PersonOutcome[] }> {
  const channel = channelOf(qb, reply.channel);
  if (!channel.group) {
    throw new SupportError("no_group", "This channel writes to one person at a time");
  }
  check(qb, reply, channel);
  if (ids.length > GROUP_LIMIT) {
    throw new SupportError("too_many", `At most ${String(GROUP_LIMIT)} incidents`, {
      limit: GROUP_LIMIT,
    });
  }
  const hash = await hashOf(reply, ids);
  const earlier = await all<ActionRecord>(qb, ACTIONS, { where: { batch: { eq: batch } } });
  for (const action of earlier) assertSame(action, hash);
  const known = new Set(earlier.map(({ incident }) => incident));
  const { recipients, excluded } = await groupRecipients(
    qb,
    ids.filter((id) => !known.has(id)),
    reply,
    earlier.map(({ recipient }) => recipient),
  );
  if (known.size === 0 && recipients.length !== confirmedRecipients) {
    throw new SupportError("recipients_changed", "The people who get it changed", {
      recipients: recipients.length,
    });
  }
  const write = async ({ id }: IncidentRecord): Promise<PersonOutcome> => {
    try {
      const request = { key: `${batch}:${id}`, hash, batch };
      return personOf(await send(qb, id, reply, actor, request));
    } catch (error) {
      // Closed or changed since the count: that person does not get it.
      if (error instanceof SupportError) return { incident: id, state: "left_out", error: null };
      report(`the message ${batch} did not leave for ${id}`, error);
      return { incident: id, state: "pending", error: null };
    }
  };
  const people = [
    ...earlier.map(personOf),
    ...excluded.map(({ id }) => ({ incident: id, state: "left_out" as const, error: null })),
  ];
  for (let index = 0; index < recipients.length; index += PARALLEL) {
    people.push(...(await Promise.all(recipients.slice(index, index + PARALLEL).map(write))));
  }
  return { batch, people };
}

const draftKey = (incident: string, user: string) => `draft:${incident}:${user}`;

/** What a person of support is writing in an incident. `channel` can also be `note`. */
export type Draft = Omit<Reply, "requests">;

export async function saveDraft(
  qb: Quickben,
  id: string,
  { channel, subject = "", body, reply = null }: Draft,
  actor: StaffActor,
): Promise<void> {
  if (channel !== "note") channelOf(qb, channel);
  const key = draftKey(id, actor.id);
  const content = { subject, body, reply };
  await atomic(qb, async (tx) => {
    // Erasing the person waits, and then deletes this draft too.
    assertKnown(await lock(tx, id));
    const known = await first<ActionRecord>(tx, ACTIONS, { key: { eq: key } });
    if (known) {
      await tx.update(ACTIONS, known.id, { type: channel, state: "draft", content }, system);
      return;
    }
    await tx.create(
      ACTIONS,
      {
        key,
        incident: id,
        type: channel,
        state: "draft",
        author: "staff",
        authorId: actor.id,
        authorName: actor.name,
        content,
      },
      system,
    );
  });
}

export async function readDraft(qb: Quickben, id: string, user: string) {
  const row = await first<ActionRecord>(qb, ACTIONS, { key: { eq: draftKey(id, user) } });
  if (row?.state !== "draft" || !row.content.body) return null;
  const { type: channel, content, updatedAt: savedAt } = row;
  const { subject = "", reply = null } = content;
  return { channel, subject, body: row.content.body, reply, savedAt };
}

export async function clearDraft(qb: Quickben, id: string, user: string): Promise<void> {
  const row = await first<ActionRecord>(qb, ACTIONS, { key: { eq: draftKey(id, user) } });
  if (!row) return;
  try {
    await qb.delete(ACTIONS, row.id, system);
  } catch (error) {
    // Another request discarded it first.
    if (!(error instanceof NotFoundError)) throw error;
  }
}

/** Messages that a stopped server left half way. They are never sent from here. */
export async function settleActions(qb: Quickben, now: Date): Promise<number> {
  const stale = await all<ActionRecord>(qb, ACTIONS, {
    where: { state: { eq: "sending" }, startedAt: { lte: iso(before(now, LEAVING_MS)) } },
  });
  for (const { id, incident } of stale) {
    await changeIncident(qb, incident, async (change) => {
      const action = await first<ActionRecord>(change.qb, ACTIONS, { id: { eq: id } });
      if (action?.state === "sending") await loseTrack(change, action, SYSTEM, now);
    });
  }
  return stale.length;
}
