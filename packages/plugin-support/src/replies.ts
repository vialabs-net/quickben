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
import { assertOpen, invalid, takeIfFree } from "./incidents";
import { documentToText, isEmptyDocument } from "./message";
import { stateOf } from "./options";
import { all, atomic, changeIncident, first, isErased, loadChange, system } from "./store";
import { after, before, iso, minutes } from "./time";

import type { Channel, SendResult } from "./channel";
import type { MessageDocument } from "./document";
import type { VariableValues } from "./message";
import type { ActionContent, ActionRecord, Datum, IncidentRecord, StaffActor } from "./records";
import type { LocalizedText, Quickben } from "@quickben/core";

/** Longest time between approving an action and sending it. */
const APPROVAL_MS = minutes(15);
const PARALLEL = 5;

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

/** The variables of the messages, with their values for this incident. */
export function variablesOf(
  qb: Quickben,
  incident: IncidentRecord,
  sender: string,
): VariableValues {
  const { variables, brand } = stateOf(qb);
  const context = { step: localize(stepLabel(qb, incident) ?? "", brand.lang), sender };
  return Object.fromEntries(
    Object.entries(variables).map(([key, { value }]) => [key, value(incident, context) ?? ""]),
  );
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
    assertOpen(change);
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

async function finish(
  qb: Quickben,
  action: ActionRecord,
  result: SendResult,
  actor: StaffActor,
): Promise<ActionRecord> {
  const { reviewMs } = stateOf(qb);
  const { sentSubject: subject, text = "", requests = [], reply } = action.content;
  const isSent = result.status === "sent";
  const redirectedTo = isSent ? result.redirectedTo : undefined;
  const error = isSent ? null : result.error;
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
        content: { ...action.content, ...(redirectedTo ? { redirectedTo } : {}) },
      },
      system,
    );
    change.log(actor, isSent ? "sent" : "send_failed", {
      body: text,
      data: {
        channel: action.type,
        ...(subject ? { subject } : {}),
        ...(action.batch ? { batch: action.batch } : {}),
        ...(redirectedTo ? { redirectedTo } : {}),
        ...(error ? { error } : {}),
      },
      at: now,
    });
    const { incident } = change;
    change.set({ undelivered: !isSent });
    if (isSent && reply && !incident.usedReplies.includes(reply)) {
      change.set({ usedReplies: [...incident.usedReplies, reply] });
    }
    if (isSent && incident.status !== "resolved") {
      const asked = requests.map((key): [string, Datum] => [
        key,
        { ...incident.data[key], requestedAt: iso(now) },
      ]);
      change.set({
        status: "waiting",
        deadlines: startReview(
          meetDeadlines(incident.deadlines, now, ["firstResponse"]),
          reviewMs,
          now,
        ),
        data: { ...incident.data, ...Object.fromEntries(asked) },
        ...takeIfFree(change, actor),
      });
    }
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

export type Exclusion = "resolved" | "unreachable" | "repeated";

/** Who gets a message to these incidents: each address once. */
export async function groupRecipients(qb: Quickben, ids: readonly string[], channelId: string) {
  const channel = channelOf(qb, channelId);
  const rows = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { id: { in: [...new Set(ids)] } },
    sort: "number",
  });
  const seen = new Set<string>();
  const recipients: IncidentRecord[] = [];
  const excluded: (Pick<IncidentRecord, "id" | "number" | "name"> & { reason: Exclusion })[] = [];
  for (const row of rows) {
    const exclude = (reason: Exclusion) =>
      excluded.push({ id: row.id, number: row.number, name: row.name, reason });
    if (row.status === "resolved") {
      exclude("resolved");
      continue;
    }
    const reachable = await channel.availability(row, qb);
    if (!reachable.available) exclude("unreachable");
    else if (seen.has(reachable.address)) exclude("repeated");
    else {
      seen.add(reachable.address);
      recipients.push(row);
    }
  }
  return { recipients, excluded };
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
  const { recipients, excluded } = await groupRecipients(qb, ids, reply.channel);
  const sample =
    recipients.find(({ id }) => id === chosen) ??
    recipients[0] ??
    (await first<IncidentRecord>(qb, INCIDENTS, { id: { in: [...ids] } }));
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
  const { groupLimit } = stateOf(qb);
  if (ids.length > groupLimit) {
    throw new SupportError("too_many", `At most ${String(groupLimit)} incidents`, {
      limit: groupLimit,
    });
  }
  let actions = await all<ActionRecord>(qb, ACTIONS, { where: { batch: { eq: batch } } });
  if (actions.length === 0) {
    const { recipients } = await groupRecipients(qb, ids, channel.id);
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
        change.set({ undelivered: true });
        change.log({ kind: "system" }, "send_failed", {
          data: { channel: action.type, unknown: true },
          at: now,
        });
      }
    });
  }
  return stale.length;
}
