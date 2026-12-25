/**
 * Writing to people, one at a time or to a group. An action is recorded before it leaves and
 * claimed once, so repeating a request never writes twice. When the outcome is unknown it is
 * not sent again: a person decides.
 */
import { localize, NotFoundError } from "@quickben/core";

import { ACTIONS, INCIDENTS } from "./collections";
import { meetDeadlines, startReview } from "./deadlines";
import { renderEmail } from "./email";
import { SupportError } from "./errors";
import { assertReopens, invalid, takeIfFree } from "./incidents";
import { documentToText, isEmptyDocument, variablesOf as namesIn } from "./message";
import { clockOf, stateOf } from "./options";
import {
  all,
  atomic,
  changeIncident,
  first,
  isErased,
  loadChange,
  reopenIncident,
  system,
} from "./store";
import { after, before, iso, minutes } from "./time";

import type { Channel, SendResult } from "./channel";
import type { MessageDocument } from "./document";
import type { VariableValues } from "./message";
import type { ActionContent, ActionRecord, Datum, IncidentRecord, StaffActor } from "./records";
import type { Change } from "./store";
import type { LocalizedText, Quickben } from "@quickben/core";

/** Longest time between approving an action and sending it. */
const APPROVAL_MS = minutes(15);
const PARALLEL = 5;
/** Most people one message can go to. */
const GROUP_LIMIT = 200;

export interface Reply {
  /** Id of a channel. */
  readonly channel: string;
  readonly subject?: string;
  readonly body: MessageDocument;
  /** Keys of the data the message asks for. */
  readonly requests?: readonly string[];
  /** Id of the saved reply it started from, to count its uses. */
  readonly reply?: string;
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

/** The variables of the messages, with their values for this incident. Without one that is missing. */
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

/** Variables of the message without a value for this incident. */
function missingIn(qb: Quickben, incident: IncidentRecord, { subject = "", body }: Reply) {
  const values = variablesOf(qb, incident, "-");
  return namesIn(subject, body).filter((name) => values[name] === undefined);
}

function check(qb: Quickben, { subject, body, requests = [] }: Reply, { format }: Channel) {
  if (isEmptyDocument(body)) throw new SupportError("empty_message", "The message is empty");
  if (format === "email" && !subject?.trim()) {
    throw new SupportError("no_subject", "The email has no subject");
  }
  const { data } = stateOf(qb);
  const unknown = requests.find((key) => !Object.hasOwn(data, key));
  if (unknown !== undefined) throw invalid("requests", `No datum "${unknown}"`);
}

function contentFor(
  qb: Quickben,
  incident: IncidentRecord,
  { subject = "", body, requests = [], reply }: Reply,
  { format }: Channel,
  sender: string,
): ActionContent {
  const values = variablesOf(qb, incident, sender);
  const source = { body, requests, ...(reply ? { reply } : {}) };
  if (format === "text") return { ...source, text: documentToText(body, values) };
  const {
    subject: sentSubject,
    html,
    text,
  } = renderEmail({ subject, body }, values, stateOf(qb).brand);
  return { ...source, subject, sentSubject, html, text };
}

/** Save the action, or return the one the same request already made. */
async function record(
  qb: Quickben,
  id: string,
  reply: Reply,
  actor: StaffActor,
  { key, batch = null }: { readonly key: string; readonly batch?: string | null },
): Promise<ActionRecord> {
  return atomic(qb, async (tx) => {
    const known = await first<ActionRecord>(tx, ACTIONS, { key: { eq: key } });
    if (known) return known;
    const change = await loadChange(tx, id);
    if (change.incident.status === "resolved") await assertReopens(change);
    const missing = missingIn(qb, change.incident, reply);
    if (missing.length > 0) {
      throw new SupportError("incomplete", `No value for ${missing.join(", ")}`, { missing });
    }
    const channel = channelOf(qb, reply.channel);
    const reachable = await channel.availability(change.incident, qb);
    if (!reachable.available) {
      throw new SupportError("no_recipient", localize(reachable.reason), {
        text: reachable.reason,
      });
    }
    const now = new Date();
    const doc = await tx.create(
      ACTIONS,
      {
        key,
        incident: id,
        type: channel.id,
        state: "approved",
        batch,
        author: "staff",
        authorId: actor.id,
        authorName: actor.name,
        approvedBy: actor.id,
        recipient: reachable.address,
        content: { ...contentFor(qb, change.incident, reply, channel, actor.name) },
        expiresAt: iso(after(now, APPROVAL_MS)),
      },
      system,
    );
    await clearDraft(tx, id, actor.id);
    return doc as unknown as ActionRecord;
  });
}

/** Take the action to send it. Of several requests at once, one gets it. */
async function claim(qb: Quickben, action: ActionRecord, actor: StaffActor): Promise<boolean> {
  return changeIncident(qb, action.incident, async (change) => {
    const now = new Date();
    const current = await first<ActionRecord>(change.qb, ACTIONS, { id: { eq: action.id } });
    if (current?.state !== "approved" || (current.expiresAt ?? "") <= iso(now)) return false;
    if (isErased(change.incident)) {
      await change.qb.delete(ACTIONS, action.id, system);
      return false;
    }
    await change.qb.update(ACTIONS, action.id, { state: "sending", startedAt: iso(now) }, system);
    // Its key is what makes the claim unique. The history does not show it.
    change.log(actor, "sending", { data: { action: action.id } });
    return true;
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

/** The person has the message: the case waits for them. */
function waitForAnswer(
  change: Change,
  { requests = [], reply }: ActionRecord["content"],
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
  const met = meetDeadlines(incident.deadlines, now, ["firstResponse"]);
  change.set({
    status: "waiting",
    deadlines: startReview(met, now, clockOf(qb)),
    data: { ...incident.data, ...Object.fromEntries(asked) },
    ...takeIfFree(change, actor),
  });
}

async function finish(
  qb: Quickben,
  action: ActionRecord,
  result: SendResult,
  actor: StaffActor,
): Promise<ActionRecord> {
  const { sentSubject: subject, text = "" } = action.content;
  const isSent = result.status === "sent";
  const redirectedTo = isSent ? result.redirectedTo : undefined;
  const error = isSent ? null : result.error;
  const bounced = !isSent && result.retryable !== true;
  return changeIncident(qb, action.incident, async (change) => {
    // The person may have been erased while the message was leaving.
    const current = await first<ActionRecord>(change.qb, ACTIONS, { id: { eq: action.id } });
    if (!current) return action;
    const now = new Date();
    const saved = await change.qb.update(
      ACTIONS,
      action.id,
      {
        state: isSent ? "sent" : "failed",
        providerId: isSent ? (result.id ?? null) : null,
        error,
        finishedAt: iso(now),
        content: {
          ...action.content,
          ...(redirectedTo ? { redirectedTo } : {}),
          ...(bounced ? { bounced } : {}),
        },
      },
      system,
    );
    if (isSent) await openForReply(change, actor, now);
    change.set({ undelivered: isSent ? null : action.type });
    change.log(actor, isSent ? "sent" : "send_failed", {
      body: text,
      data: {
        channel: action.type,
        ...(subject ? { subject } : {}),
        ...(action.batch ? { batch: action.batch } : {}),
        ...(redirectedTo ? { redirectedTo } : {}),
        ...(error ? { error, bounced } : {}),
      },
      at: now,
    });
    if (isSent) waitForAnswer(change, action.content, actor, now);
    return saved as unknown as ActionRecord;
  });
}

async function run(qb: Quickben, action: ActionRecord, actor: StaffActor): Promise<ActionRecord> {
  if (!(await claim(qb, action, actor))) {
    return (await first<ActionRecord>(qb, ACTIONS, { id: { eq: action.id } })) ?? action;
  }
  const { sentSubject: subject = "", html = "", text = "" } = action.content;
  const { incident } = await loadChange(qb, action.incident);
  const result = await channelOf(qb, action.type).send({
    to: action.recipient ?? "",
    subject,
    html,
    text,
    idempotencyKey: `support-${action.id}`,
    incident,
    user: { id: actor.id },
    qb,
  });
  return finish(qb, action, result, actor);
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
  return run(qb, await record(qb, id, reply, actor, { key: `${id}:${requestKey}` }), actor);
}

/** Why a person of a group does not get the message. */
export const exclusions = ["resolved", "unreachable", "bounced", "incomplete", "repeated"] as const;
export type Exclusion = (typeof exclusions)[number];

/** The addresses the provider refused the last time. */
async function bouncedIn(qb: Quickben, addresses: readonly string[]): Promise<Set<string>> {
  const last = await all<ActionRecord>(qb, ACTIONS, {
    where: { recipient: { in: [...addresses] }, state: { in: ["sent", "failed"] } },
    sort: "finishedAt",
  });
  const byAddress = new Map(last.map(({ recipient, content }) => [recipient, content.bounced]));
  return new Set(addresses.filter((address) => byAddress.get(address) === true));
}

/** Who gets a message to these incidents, in their order: each address once. */
async function groupRecipients(qb: Quickben, ids: readonly string[], reply: Reply) {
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
  const seen = new Set<string>();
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
  const { incident } = await loadChange(qb, id);
  const {
    sentSubject = "",
    html = "",
    text = "",
  } = contentFor(qb, incident, reply, channel, actor.name);
  return channel.send({
    to,
    subject: sentSubject,
    html,
    text,
    idempotencyKey: `support-test-${crypto.randomUUID()}`,
    incident,
    user: { id: actor.id },
    qb,
  });
}

/** The last message of an incident, when it did not arrive: to correct it and send it again. */
export async function readFailed(qb: Quickben, { id, undelivered }: IncidentRecord) {
  if (!undelivered) return null;
  const [last] = await all<ActionRecord>(qb, ACTIONS, {
    where: { incident: { eq: id }, state: { eq: "failed" } },
    sort: "-finishedAt",
    limit: 1,
  });
  if (!last?.content.body) return null;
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
  };
}

export interface GroupReply extends Reply {
  /** Id of the request. Repeating it finishes the same batch. */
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
) {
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
  let actions = await all<ActionRecord>(qb, ACTIONS, { where: { batch: { eq: batch } } });
  if (actions.length === 0) {
    const { recipients } = await groupRecipients(qb, ids, reply);
    if (recipients.length !== confirmedRecipients) {
      throw new SupportError("recipients_changed", "The people who get it changed", {
        recipients: recipients.length,
      });
    }
    actions = await recordBatch(qb, recipients, reply, batch, actor);
  }
  const results: ActionRecord[] = [];
  for (let index = 0; index < actions.length; index += PARALLEL) {
    const slice = actions.slice(index, index + PARALLEL);
    const settled = await Promise.allSettled(slice.map((action) => run(qb, action, actor)));
    for (const [position, outcome] of settled.entries()) {
      const action = slice[position];
      if (outcome.status === "fulfilled") results.push(outcome.value);
      else if (action) results.push(action);
    }
  }
  return {
    batch,
    sent: results.filter(({ state }) => state === "sent").length,
    failed: results
      .filter(({ state }) => state === "failed")
      .map(({ incident, error }) => ({ incident, error })),
    /** Not finished, or with an unknown outcome. */
    pending: results.filter(({ state }) => state !== "sent" && state !== "failed").length,
  };
}

async function recordBatch(
  qb: Quickben,
  recipients: readonly IncidentRecord[],
  reply: Reply,
  batch: string,
  actor: StaffActor,
): Promise<ActionRecord[]> {
  const actions: ActionRecord[] = [];
  for (const { id } of recipients) {
    try {
      actions.push(await record(qb, id, reply, actor, { key: `${batch}:${id}`, batch }));
    } catch (error) {
      // Closed or changed since the count: that person does not get it.
      if (!(error instanceof SupportError)) throw error;
    }
  }
  return actions;
}

const draftKey = (incident: string, user: string) => `draft:${incident}:${user}`;

/** What a person of support is writing in an incident. `channel` can also be `note`. */
export interface Draft {
  readonly channel: string;
  readonly subject?: string;
  readonly body: MessageDocument;
  /** Id of the saved reply it started from. */
  readonly reply?: string | null;
}

/** Keep the draft of `actor`: one for each incident. */
export async function saveDraft(
  qb: Quickben,
  id: string,
  { channel, subject, body, reply }: Draft,
  actor: StaffActor,
): Promise<void> {
  if (channel !== "note") channelOf(qb, channel);
  const key = draftKey(id, actor.id);
  const content = {
    ...(subject === undefined ? {} : { subject }),
    body,
    ...(reply ? { reply } : {}),
  };
  await atomic(qb, async (tx) => {
    const known = await first<ActionRecord>(tx, ACTIONS, { key: { eq: key } });
    if (known) {
      await tx.update(ACTIONS, known.id, { type: channel, state: "draft", content }, system);
      return;
    }
    const incident = await first<IncidentRecord>(tx, INCIDENTS, { id: { eq: id } });
    if (!incident) throw new NotFoundError("The incident does not exist");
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

/** Actions that a stopped server left half way. They are never sent from here. */
export async function settleActions(qb: Quickben, now: Date): Promise<number> {
  const stale = await all<ActionRecord>(qb, ACTIONS, {
    where: {
      or: [
        { state: { eq: "approved" }, expiresAt: { lte: iso(now) } },
        { state: { eq: "sending" }, startedAt: { lte: iso(before(now, APPROVAL_MS)) } },
      ],
    },
  });
  for (const { id, incident } of stale) {
    await changeIncident(qb, incident, async (change) => {
      const action = await first<ActionRecord>(change.qb, ACTIONS, { id: { eq: id } });
      const finishedAt = iso(now);
      if (action?.state === "approved") {
        const error = "It was not sent in time";
        await change.qb.update(ACTIONS, id, { state: "expired", finishedAt, error }, system);
      }
      if (action?.state === "sending") {
        const error = "Unknown outcome: check before sending it again";
        await change.qb.update(ACTIONS, id, { state: "failed", finishedAt, error }, system);
        change.set({ undelivered: action.type });
        change.log({ kind: "system" }, "send_failed", {
          data: { channel: action.type, unknown: true },
          at: now,
        });
      }
    });
  }
  return stale.length;
}
