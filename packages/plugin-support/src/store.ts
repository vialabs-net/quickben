import { ConflictError } from "@quickben/core";

import { ACTIONS, CAUSES, EVENTS, INCIDENTS } from "./collections";
import {
  isMoreUrgent,
  isPending,
  meetDeadlines,
  nextDueAt,
  reopenedDeadlines,
  retime,
  startDeadlines,
} from "./deadlines";
import { clockOf, stateOf } from "./options";
import { before, iso, minutes } from "./time";

import type { Terms } from "./deadlines";
import type { DetectedDatum, PastStep, Related, Severity, Subject } from "./process";
import type {
  Actor,
  CauseRecord,
  Datum,
  DatumMap,
  EventRecord,
  EventType,
  IncidentRecord,
  Resolution,
} from "./records";
import type { Quickben, RequestContext } from "@quickben/core";

/** Trusted server code: no user, access rules skipped. */
export const system: RequestContext = { user: null, overrideAccess: true };
export const SYSTEM: Actor = { kind: "system" };

/** More documents than any of these reads returns. */
const EVERY = 100_000;

interface Query {
  readonly where?: object;
  readonly sort?: string | readonly string[];
  readonly limit?: number;
  readonly select?: readonly string[];
}

export async function all<T>(qb: Quickben, slug: string, query: Query = {}): Promise<T[]> {
  const { docs } = await qb.find(slug, { limit: EVERY, sort: "id", ...query } as never, system);
  return docs as unknown as T[];
}

export async function first<T>(qb: Quickben, slug: string, where: object): Promise<T | null> {
  const [doc] = await all<T>(qb, slug, { where, limit: 1 });
  return doc ?? null;
}

const ATTEMPTS = 12;

/**
 * Run `work` in a transaction, again when another request took one of its unique values first.
 * Everything here that must happen once has a unique key, so the second time `work` reads what
 * the other request wrote. It needs its own transaction: do not call it inside another one.
 */
export async function atomic<T>(qb: Quickben, work: (tx: Quickben) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await qb.transaction(work);
    } catch (error) {
      if (!(error instanceof ConflictError) || attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 5));
    }
  }
}

const ERASED = "erased:";
export const erasedSubject = () => `${ERASED}${crypto.randomUUID()}`;
export const isErased = ({ subject }: Pick<IncidentRecord, "subject">): boolean =>
  subject.startsWith(ERASED);

export const openKeyOf = (process: string, cause: string, subject: string): string =>
  [process, cause, subject].join("|");
export const detectionKeyOf = (process: string, track: string): string => `${process}|${track}`;

type Fields = Partial<Omit<IncidentRecord, "id" | "createdAt" | "updatedAt" | "revision">>;

interface NewEvent {
  readonly data?: Readonly<Record<string, unknown>>;
  readonly body?: string | null;
  readonly at?: Date | string;
  readonly source?: string;
}

/**
 * The changes of one incident inside a transaction. `save` writes them with their events. The
 * key of an event holds the revision, so two requests that change the same revision cannot both
 * be saved: one starts again.
 */
export class Change {
  private patch: Fields = {};
  private readonly events: (NewEvent & { type: EventType; actor: Actor })[] = [];
  private current: IncidentRecord;

  constructor(
    readonly qb: Quickben,
    incident: IncidentRecord,
  ) {
    this.current = incident;
  }

  get incident(): IncidentRecord {
    return this.current;
  }

  set(fields: Fields): this {
    this.patch = { ...this.patch, ...fields };
    this.current = { ...this.current, ...fields };
    return this;
  }

  log(actor: Actor, type: EventType, event: NewEvent = {}): this {
    this.events.push({ ...event, type, actor });
    return this;
  }

  async save(): Promise<IncidentRecord> {
    const { id, status, deadlines, revision } = this.current;
    if ("status" in this.patch || "deadlines" in this.patch) {
      this.set({ dueAt: nextDueAt(status, deadlines) });
    }
    // The erasure of a person deletes events, so their keys are not enough.
    const { revision: stored } = await lock(this.qb, id);
    if (stored !== revision) throw new ConflictError("The incident changed");
    if (this.events.length > 0) {
      // Without events the revision is not written: it could put back an older one.
      const next = { ...this.patch, revision: revision + 1 };
      await this.saveEvents(next.revision);
      await this.qb.update(INCIDENTS, id, next, system);
      this.current = { ...this.current, revision: next.revision };
    } else if (Object.keys(this.patch).length > 0) {
      await this.qb.update(INCIDENTS, id, { ...this.patch }, system);
    }
    this.patch = {};
    this.events.length = 0;
    return this.current;
  }

  private async saveEvents(revision: number): Promise<void> {
    const { id } = this.current;
    const now = new Date();
    for (const [index, event] of this.events.entries()) {
      const { type, actor, data = {}, body = null, at = now, source = null } = event;
      await this.qb.create(
        EVENTS,
        {
          key: [id, revision, index].join(":"),
          incident: id,
          type,
          actor: actor.kind,
          actorId: actor.id ?? null,
          actorName: actor.name ?? null,
          data,
          body,
          at: new Date(at).toISOString(),
          source,
        },
        system,
      );
    }
  }
}

/** Lock an incident until the transaction ends, and read it. */
export const lock = async (qb: Quickben, id: string): Promise<IncidentRecord> =>
  (await qb.update(INCIDENTS, id, {}, system)) as unknown as IncidentRecord;

export async function loadChange(qb: Quickben, id: string): Promise<Change> {
  return new Change(qb, await lock(qb, id));
}

/** Change one incident in its own transaction. Throws `NotFoundError` when it does not exist. */
export async function changeIncident<T>(
  qb: Quickben,
  id: string,
  work: (change: Change) => Promise<T> | T,
): Promise<T> {
  return atomic(qb, async (tx) => {
    const change = await loadChange(tx, id);
    const result = await work(change);
    await change.save();
    return result;
  });
}

/** Longest a message takes to leave. After it, nobody knows what happened. */
export const LEAVING_MS = minutes(15);

/** Whether a message of this incident is on its way out: until then nobody closes it. */
export async function isLeaving(qb: Quickben, id: string, now: Date): Promise<boolean> {
  const since = iso(before(now, LEAVING_MS));
  const where = { incident: { eq: id }, state: { eq: "sending" }, startedAt: { gt: since } };
  return (await first(qb, ACTIONS, where)) !== null;
}

export async function causeOf(qb: Quickben, id: string): Promise<CauseRecord | null> {
  let next = id;
  // A merge never makes a loop; the limit is for data changed by hand.
  for (let hop = 0; hop < 50; hop += 1) {
    const cause: CauseRecord | null = await first<CauseRecord>(qb, CAUSES, { id: { eq: next } });
    if (!cause?.mergedInto) return cause;
    next = cause.mergedInto;
  }
  return null;
}

/** The incidents of the same person or, when nobody knows who they are, of the same subject. */
export const ofSame = (subject: string, person: string | null = null) => ({
  or: [{ subject: { eq: subject } }, ...(person ? [{ person: { eq: person } }] : [])],
});

/** `person` is who the incident is of. It stays when the app does not know whose the subject is. */
export const personFields = (
  subject: Subject,
  { contact, person }: Partial<Pick<IncidentRecord, "contact" | "person">> = {},
) => ({
  person: subject.person ?? person ?? null,
  name: subject.name ?? null,
  email: contact?.email ?? subject.email ?? null,
  phone: contact?.phone ?? subject.phone ?? null,
});

const causeFields = (cause: CauseRecord) => ({
  cause: cause.id,
  severity: cause.severity,
  resolver: cause.resolver,
  resolverName: cause.resolverName,
});

export interface OpenInput {
  readonly process: string;
  readonly cause: CauseRecord;
  readonly subject: Subject;
  readonly now: Date;
  readonly fields: Fields & { readonly summary: string };
}

/** Create an incident. Throws `ConflictError` when there is one open for the same problem. */
export async function openIncident(qb: Quickben, input: OpenInput): Promise<Change> {
  const { process, cause, subject, now, fields } = input;
  const [last] = await all<IncidentRecord>(qb, INCIDENTS, {
    sort: "-number",
    limit: 1,
    select: ["number"],
  });
  const deadlines = startDeadlines(cause, now, clockOf(qb));
  const doc = await qb.create(
    INCIDENTS,
    {
      number: (last?.number ?? 0) + 1,
      process,
      ...causeFields(cause),
      ...personFields(subject),
      subject: subject.key,
      origin: subject.origin ?? null,
      openKey: openKeyOf(process, cause.id, subject.key),
      openedFacts: fields.facts ?? {},
      stepSince: iso(now),
      openedAt: iso(now),
      deadlines,
      dueAt: nextDueAt("new", deadlines),
      ...fields,
    },
    system,
  );
  return new Change(qb, doc as unknown as IncidentRecord);
}

export function resolveIncident(change: Change, actor: Actor, resolution: Resolution, now: Date) {
  const { deadlines } = change.incident;
  change
    .set({
      status: "resolved",
      openKey: null,
      resolvedAt: iso(now),
      resolvedBy: actor.kind,
      resolution,
      deadlines: meetDeadlines(deadlines, now),
    })
    .log(actor, "resolved", { data: { ...resolution }, at: now });
}

/** Its subject, e.g. a phone, is now of another person: the incident stays with who had it. */
export function detach(change: Change): Change {
  const { process, cause, status } = change.incident;
  const subject = `case:${crypto.randomUUID()}`;
  const openKey = status === "resolved" ? null : openKeyOf(process, cause, subject);
  return change.set({ subject, openKey, detectionKey: null });
}

/**
 * Close it because the person has `rival` open, which takes the emails that nobody answered.
 * It stays open when `rival` is of another person.
 */
export async function joinIncident(change: Change, rival: IncidentRecord, now: Date) {
  const { qb, incident } = change;
  if (incident.person !== null && incident.person !== rival.person) {
    detach(change);
    return;
  }
  const { response } = incident.deadlines;
  resolveIncident(change, SYSTEM, { type: "duplicate", number: rival.number }, now);
  if (!isPending(response)) return;
  const where = { incident: { eq: incident.id }, type: { eq: "received" } };
  for (const { id } of await all<EventRecord>(qb, EVENTS, { where })) {
    await qb.update(EVENTS, id, { incident: rival.id }, system);
  }
  const deadlines = { ...rival.deadlines, response };
  await new Change(qb, rival).set({ status: "in_progress", deadlines }).save();
}

/** Open it again. A detector starts it over; support has it in hand and a day to solve it. */
export function reopenIncident(
  change: Change,
  { cause, actor, reason, now }: { cause: CauseRecord; actor: Actor; reason?: string; now: Date },
) {
  const { process, subject, reopened } = change.incident;
  const clock = clockOf(change.qb);
  const isNew = actor.kind === "system";
  change
    .set({
      ...causeFields(cause),
      status: isNew ? "new" : "in_progress",
      level: 1,
      openKey: openKeyOf(process, cause.id, subject),
      openedAt: iso(now),
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      reopened: reopened + 1,
      undelivered: null,
      deadlines: isNew ? startDeadlines(cause, now, clock) : reopenedDeadlines(now, clock),
    })
    .log(actor, "reopened", { data: reason ? { reason } : {}, at: now });
}

/** The terms of an incident: the ones of its cause or, when it has another severity, its own. */
export const termsOf = (qb: Quickben, severity: Severity, cause: CauseRecord | null): Terms =>
  cause?.severity === severity ? cause : stateOf(qb).terms[severity];

export function severityFields(
  { qb, incident }: Change,
  severity: Severity,
  cause: CauseRecord | null,
) {
  const terms = termsOf(qb, severity, cause);
  const nearest = isMoreUrgent(severity, incident.severity);
  const from = nearest ? new Date() : new Date(incident.openedAt);
  return {
    severity,
    deadlines: retime(incident.deadlines, terms, { from, clock: clockOf(qb), nearest }),
  };
}

/** Change the cause in force, with its process, its severity, its deadlines and who solves it. */
export function applyCause(change: Change, cause: CauseRecord) {
  const { process, status, subject, level, step } = change.incident;
  const { resolver, resolverName, severity } = causeFields(cause);
  change.set({
    ...severityFields(change, severity, cause),
    cause: cause.id,
    process: cause.process,
    step: process === cause.process ? step : cause.step,
    openKey: status === "resolved" ? null : openKeyOf(cause.process, cause.id, subject),
    ...(level === 1 ? { resolver, resolverName } : {}),
  });
}

export async function logPast(change: Change, history: readonly PastStep[] = []) {
  if (history.length === 0) return;
  const known = await all<EventRecord>(change.qb, EVENTS, {
    where: { incident: { eq: change.incident.id }, type: { eq: "past" } },
  });
  const seen = new Set(known.map(({ at, data }) => `${at}|${String(data.text)}`));
  for (const { at, text } of history) {
    if (!seen.has(`${iso(at)}|${text}`)) {
      change.log({ kind: "customer" }, "past", { data: { text }, at });
    }
  }
}

const isSameRecord = (a?: Related, b?: Related) => a?.type === b?.type && a?.id === b?.id;

function detectedDatum(
  current: Datum | undefined,
  { value, note, related }: DetectedDatum,
  now: Date,
): Datum {
  const isKnown = current?.value === value && (current.note ?? "") === (note ?? "");
  if (isKnown && isSameRecord(current.related, related)) return current;
  return {
    ...(current?.requestedAt ? { requestedAt: current.requestedAt } : {}),
    value,
    source: "system",
    providedAt: (isKnown ? current.providedAt : undefined) ?? iso(now),
    ...(note ? { note } : {}),
    ...(related ? { related } : {}),
  };
}

export function withDetected(
  data: DatumMap,
  detected: Readonly<Record<string, DetectedDatum | undefined>> = {},
  now: Date,
): DatumMap {
  const next: Record<string, DatumMap[string]> = { ...data };
  for (const [key, datum] of Object.entries(detected)) {
    const current = data[key];
    if (datum?.value && current?.source !== "staff") {
      next[key] = detectedDatum(current, datum, now);
    }
  }
  return next;
}
