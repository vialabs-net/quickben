/** What people write in a chat, such as WhatsApp: into the case that talks with them, or a new one. */
import { cleanFileName, ConflictError, NotFoundError } from "@quickben/core";

import { ensureCatalog } from "./catalog";
import { ACTIONS, CAUSES, EVENTS, INCIDENTS } from "./collections";
import { CUSTOMER, deleteFiles, incidentNow, keepFiles, takeUp } from "./inbox";
import { invalid, processOf } from "./incidents";
import { cleanFacts, stateOf } from "./options";
import { unclassifiedCode } from "./process";
import {
  all,
  atomic,
  first,
  loadChange,
  ofSame,
  openIncident,
  openKeyOf,
  personFields,
  withDetected,
} from "./store";
import { cleanText, cutMiddle, MAX_TEXT } from "./text";
import { after, before, days, hours, iso } from "./time";

import type { Channel, ChannelAvailability } from "./channel";
import type { DetectedDatum, Subject, SubjectWithFacts } from "./process";
import type {
  ActionRecord,
  CauseRecord,
  EventRecord,
  IncidentRecord,
  ReceivedData,
  ReceivedFile,
} from "./records";
import type { Change } from "./store";
import type { LocalizedText, Quickben } from "@quickben/core";

/** A case that was resolved opens again when the person goes on writing. Later it is another one. */
const REOPENS_MS = days(7);
const MAX_SUMMARY = 140;

/** The case that a message opens. */
export interface InboundIncident extends SubjectWithFacts {
  readonly process: string;
  /** One line for the card. Default: the start of the message. */
  readonly summary?: string;
  /** Data that the message brings, by the keys of the `data` option. */
  readonly data?: Readonly<Record<string, DetectedDatum | undefined>>;
  /**
   * Whether the message says who wrote it, e.g. with a code that the app put in it. Otherwise
   * `subject` is only who has that phone, and the case that already talks with it goes first.
   */
  readonly identified?: boolean;
}

/** A message that a person wrote in a channel of text. */
export interface InboundMessage {
  /** Id of the channel, e.g. `whatsapp`. */
  readonly channel: string;
  /** The id the provider gave it: the same message is saved once. */
  readonly id: string;
  /** The phone it came from, as `send` of the channel takes it. */
  readonly from: string;
  readonly text: string;
  /** When they wrote it. Default: now. */
  readonly at?: Date;
  readonly files?: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** The case to open when no other takes the message. */
  readonly incident?: InboundIncident;
}

const sourceOf = (channel: string, from = "") => [channel, from].filter(Boolean).join(":") + ":";

/** The case of the last message between support and this phone. */
async function talkOf(qb: Quickben, { channel, from }: InboundMessage, now: Date) {
  const received = await all<EventRecord>(qb, EVENTS, {
    where: { source: { startsWith: sourceOf(channel, from) } },
    sort: "-at",
    limit: 1,
  });
  const sent = await all<ActionRecord>(qb, ACTIONS, {
    where: { recipient: { eq: from }, type: { eq: channel }, state: { eq: "sent" } },
    sort: "-finishedAt",
    limit: 1,
  });
  const [last] = [
    ...received.map(({ incident, at }) => ({ incident, at })),
    ...sent.map(({ incident, finishedAt }) => ({ incident, at: finishedAt ?? "" })),
  ].toSorted((a, b) => b.at.localeCompare(a.at));
  const talk = last && (await incidentNow(qb, { id: { eq: last.incident } }));
  if (!talk) return null;
  const isOver =
    talk.status === "resolved" && (talk.resolvedAt ?? "") < iso(before(now, REOPENS_MS));
  return isOver ? null : talk;
}

/** Whether a message that says who wrote it goes on with this talk. */
async function isOfTalk(qb: Quickben, talk: IncidentRecord, { key, person }: Subject) {
  // The app starts another request.
  if (talk.status === "resolved") return false;
  if (talk.person !== null) return talk.person === person;
  // Nobody knew who they were. The case becomes theirs, unless they have the same one.
  const openKey = openKeyOf(talk.process, talk.cause, key);
  return (await first(qb, INCIDENTS, { openKey: { eq: openKey } })) === null;
}

async function takerOf(qb: Quickben, message: InboundMessage, now: Date) {
  const { incident } = message;
  const talk = await talkOf(qb, message, now);
  if (talk && (!incident?.identified || (await isOfTalk(qb, talk, incident.subject)))) return talk;
  if (!incident) return null;
  const { key, person } = incident.subject;
  const [open] = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { ...ofSame(key, person), status: { ne: "resolved" } },
    sort: "-openedAt",
    limit: 1,
  });
  return open ?? null;
}

const startOf = (text: string): string => {
  const line = Array.from(text.split("\n")[0] ?? "");
  return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY).join("")}…` : line.join("");
};

interface Moment {
  readonly now: Date;
  /** When the person wrote. */
  readonly at: Date;
}

async function open(
  qb: Quickben,
  { process: id, subject, facts, summary, data }: InboundIncident,
  start: string,
  { now, at }: Moment,
): Promise<Change> {
  const process = processOf(qb, id);
  const code = unclassifiedCode(process);
  const cause = await first<CauseRecord>(qb, CAUSES, { code: { eq: code } });
  if (!cause) throw new NotFoundError(`The catalog has no cause "${code}"`);
  const change = await openIncident(qb, {
    process: id,
    cause,
    subject,
    now,
    fields: {
      summary: startOf(summary ?? "") || start,
      step: cause.step,
      facts: cleanFacts(stateOf(qb), facts),
      data: withDetected({}, data, now),
    },
  });
  return change.log(CUSTOMER, "opened", { at });
}

async function take(
  qb: Quickben,
  found: IncidentRecord,
  incident: InboundIncident | undefined,
  now: Date,
): Promise<Change> {
  const change = await loadChange(qb, found.id);
  if (change.incident.revision !== found.revision) throw new ConflictError("It changed");
  if (!incident) return change;
  const { subject, facts, data, identified } = incident;
  if (identified && found.person === null) {
    change.set({
      ...personFields(subject, found),
      subject: subject.key,
      openKey: openKeyOf(found.process, found.cause, subject.key),
    });
  }
  // Two people can have the same phone.
  if (change.incident.person !== (subject.person ?? null)) return change;
  return change.set({
    data: withDetected(found.data, data, now),
    facts: { ...found.facts, ...cleanFacts(stateOf(qb), facts) },
  });
}

/** Whether two numbers are the same phone, also when one has no country code. */
function isSamePhone(one: string, other: string): boolean {
  const [a, b] = [one, other].map((phone) => phone.replaceAll(/\D/g, ""));
  if (!a || !b || Math.min(a.length, b.length) < 7) return one === other;
  return a.endsWith(b) || b.endsWith(a);
}

async function save(qb: Quickben, message: InboundMessage, files: readonly ReceivedFile[]) {
  const { channel, id, from, incident } = message;
  const source = sourceOf(channel, from) + id;
  const body = cleanText(cutMiddle(message.text));
  return atomic(qb, async (tx) => {
    if (await first(tx, EVENTS, { source: { eq: source } })) return "repeated";
    const now = new Date();
    const at = message.at && message.at < now ? message.at : now;
    const found = await takerOf(tx, message, now);
    const start = startOf(body) || (files[0]?.name ?? "");
    const change = found
      ? await take(tx, found, incident, now)
      : incident && (await open(tx, incident, start, { now, at }));
    if (!change) return null;
    const { phone, contact } = change.incident;
    if (!phone) change.set({ phone: from, contact: { ...contact, phone: from } });
    const data: ReceivedData = {
      channel,
      subject: "",
      address: from,
      ...(message.text.length > MAX_TEXT ? { cut: true } : {}),
      ...(phone && !isSamePhone(phone, from) ? { from } : {}),
      files,
    };
    change.log(CUSTOMER, "received", { source, body: body || null, data: { ...data }, at });
    const { status } = change.incident;
    await takeUp(change, now);
    // Nobody attends it yet.
    if (status === "new") change.set({ status });
    await change.save();
    return "saved";
  });
}

/**
 * Save what a person wrote in a chat. It goes to the case that talks with that phone, to the one
 * the person has open or, with `incident`, to a new one. `null` means that no case took it.
 *
 * It throws while the message is not saved: call it again.
 */
export async function receiveMessage(
  qb: Quickben,
  message: InboundMessage,
): Promise<"saved" | "repeated" | null> {
  const state = stateOf(qb);
  if (state.channels.get(message.channel)?.format !== "text") {
    throw invalid("channel", `No channel of text "${message.channel}"`);
  }
  if (message.incident) await ensureCatalog(qb, state);
  const sent = (message.files ?? []).map(({ name, bytes }) => ({
    name: cleanFileName(name),
    bytes,
  }));
  const files = await keepFiles(qb, sent);
  let result: Awaited<ReturnType<typeof save>> = null;
  try {
    result = await save(qb, message, files);
  } finally {
    if (result !== "saved") await deleteFiles(qb, files);
  }
  return result;
}

/** Options of {@link chatChannel}. */
export interface ChatChannelOptions extends Pick<Channel, "id" | "label" | "send" | "notice"> {
  /** How long support can answer, in milliseconds from their last message. Default: 24 hours. */
  readonly window?: number;
}

const notYet: LocalizedText = {
  en: "They have not written here yet. Only they can start.",
  es: "Todavía no escribe por aquí, y solo la persona puede empezar.",
};
const closed = (window: number): LocalizedText => {
  const count = String(Math.round(window / hours(1)));
  return {
    en: `Their last message is more than ${count} hours old: it can no longer be answered here.`,
    es: `Pasaron más de ${count} horas desde su último mensaje: por aquí ya no se puede responder.`,
  };
};

/**
 * A chat that only the person can start, as in WhatsApp: support can answer for some time after
 * their last message. Give each message that arrives to {@link receiveMessage}.
 */
export function chatChannel({ window = hours(24), ...channel }: ChatChannelOptions): Channel {
  return {
    ...channel,
    format: "text",
    answersOnly: true,
    async availability({ subject, person }, qb): Promise<ChannelAvailability> {
      const cases = await all<IncidentRecord>(qb, INCIDENTS, {
        where: ofSame(subject, person),
        select: ["number"],
      });
      const [last] = await all<EventRecord>(qb, EVENTS, {
        where: {
          incident: { in: cases.map(({ id }) => id) },
          source: { startsWith: sourceOf(channel.id) },
        },
        sort: "-at",
        limit: 1,
      });
      const { address } = (last?.data ?? {}) as Partial<ReceivedData>;
      if (!last || !address) return { available: false, reason: notYet };
      const until = after(new Date(last.at), window);
      if (until <= new Date()) return { available: false, reason: closed(window) };
      return { available: true, address, until: iso(until) };
    },
  };
}
