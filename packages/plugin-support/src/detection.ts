import { CAUSES, INCIDENTS } from "./collections";
import { isPending } from "./deadlines";
import { cleanFacts } from "./options";
import { detectorsOf } from "./process";
import {
  all,
  applyCause,
  atomic,
  causeOf,
  Change,
  detach,
  detectionKeyOf,
  first,
  isLeaving,
  joinIncident,
  logPast,
  openIncident,
  openKeyOf,
  personFields,
  reopenIncident,
  resolveIncident,
  SYSTEM,
  withDetected,
} from "./store";
import { days, iso } from "./time";

import type { SupportState } from "./options";
import type { Facts, Observation, Problem, Signal, Subject, SupportProcess } from "./process";
import type { CauseRecord, IncidentRecord } from "./records";
import type { Quickben } from "@quickben/core";

/** A problem that comes back later than this opens a new incident. */
const REOPEN_MS = days(30);

export type Decision = "nothing" | "create" | "refresh" | "close" | "reopen" | "replace" | "clear";

export const signalKeyOf = (signal: Signal): string | null =>
  signal.kind === "problem" ? `${signal.cause}|${signal.evidence ?? "open"}` : null;

/** What to do with the incident that already follows this track, if there is one. */
export function decide(
  holder: Pick<IncidentRecord, "status" | "signalKey" | "resolvedAt"> | null,
  signal: Signal,
  now: Date,
): Decision {
  if (!holder) return signal.kind === "problem" ? "create" : "nothing";
  if (holder.status !== "resolved") return signal.kind === "done" ? "close" : "refresh";
  // Resolved, and the problem went away: the next one is a new one.
  if (signal.kind !== "problem") return holder.signalKey === null ? "nothing" : "clear";
  // Someone closed it knowing about this same problem.
  if (holder.signalKey === signalKeyOf(signal)) return "nothing";
  const age = now.getTime() - new Date(holder.resolvedAt ?? 0).getTime();
  return age <= REOPEN_MS ? "reopen" : "replace";
}

export interface DetectionResult {
  readonly process: string;
  observed: number;
  opened: number;
  reopened: number;
  closed: number;
  /** Subjects that could not be handled. The next run tries again. */
  failed: number;
  error?: string;
}

interface Target {
  readonly process: SupportProcess;
  readonly observation: Observation;
  readonly facts: Facts;
  readonly now: Date;
}

const stepOf = (signal: Signal, cause: CauseRecord | null): string | null =>
  signal.step ?? (signal.kind === "problem" ? (cause?.step ?? null) : null);

const problemFields = (signal: Problem, cause: CauseRecord, now: Date) => ({
  summary: signal.summary,
  related: signal.related ?? null,
  step: stepOf(signal, cause),
  stepSince: iso(signal.since ?? now),
});

const latest = ({ observation: { subject, signal }, facts }: Target, change: Change) => ({
  ...personFields(subject, change.incident),
  facts,
  signalKey: signalKeyOf(signal),
});

/** The subject, e.g. a phone, is now of another person. */
const isTaken = ({ person: before }: IncidentRecord, { person: now }: Subject): boolean =>
  before !== null && before !== (now ?? before);

/** The incident of a subject. The one of who had it before stays with that person. */
async function incidentOf(qb: Quickben, { observation: { subject } }: Target, where: object) {
  const found = await first<IncidentRecord>(qb, INCIDENTS, where);
  if (!found || !isTaken(found, subject)) return found;
  await detach(new Change(qb, found)).save();
  return null;
}

const reasonOf = ({ reason, summary }: Problem) => reason ?? summary;

/**
 * Whether this track can have an open incident of `cause`. When the subject already has one, it
 * takes over the track and `holder`, the one that had it, closes as a duplicate.
 */
async function claim(qb: Quickben, target: Target, cause: CauseRecord, holder: Change | null) {
  const { process, observation, now } = target;
  const rival = await incidentOf(qb, target, {
    openKey: { eq: openKeyOf(process.id, cause.id, observation.subject.key) },
  });
  if (!rival || rival.id === holder?.incident.id) return true;
  if (holder) {
    holder.set({ detectionKey: null });
    if (holder.incident.status !== "resolved") {
      await joinIncident(holder, rival, now);
    }
    await holder.save();
  }
  if (rival.detectionKey === null && observation.signal.kind === "problem") {
    await new Change(qb, rival)
      .set({
        detectionKey: detectionKeyOf(process.id, observation.track),
        signalKey: signalKeyOf(observation.signal),
        detectedCause: cause.id,
      })
      .log(SYSTEM, "detected", {
        data: { cause: cause.title, reason: reasonOf(observation.signal) },
        at: now,
      })
      .save();
  }
  return false;
}

async function create(qb: Quickben, target: Target, signal: Problem, cause: CauseRecord) {
  const { process, observation, facts, now } = target;
  if (!(await claim(qb, target, cause, null))) return;
  const change = await openIncident(qb, {
    process: process.id,
    cause,
    subject: observation.subject,
    now,
    fields: {
      ...problemFields(signal, cause, now),
      facts,
      data: withDetected({}, signal.data, now),
      detectedCause: cause.id,
      detectionKey: detectionKeyOf(process.id, observation.track),
      signalKey: signalKeyOf(signal),
    },
  });
  await logPast(change, signal.history);
  change.log(SYSTEM, "opened", { data: { reason: reasonOf(signal) }, at: now });
  await change.save();
}

async function reopen(target: Target, change: Change, signal: Problem, cause: CauseRecord) {
  const { now } = target;
  if (!(await claim(change.qb, target, cause, change))) return;
  reopenIncident(change, { cause, actor: SYSTEM, reason: reasonOf(signal), now });
  change.set({
    ...latest(target, change),
    ...problemFields(signal, cause, now),
    data: withDetected(change.incident.data, signal.data, now),
    detectedCause: cause.id,
    confirmedCause: null,
  });
  await logPast(change, signal.history);
}

function moveStep(change: Change, step: string | null, now: Date) {
  if (step === null || change.incident.step === step) return;
  change
    .set({ step, stepSince: iso(now) })
    .log({ kind: "customer" }, "step", { data: { step }, at: now });
}

/** The data after a signal. The same problem does not bring back what support cleared. */
function dataAfter({ data, signalKey }: IncidentRecord, signal: Signal, now: Date) {
  if (signal.kind === "progress") return data;
  const isSame = signalKey === signalKeyOf(signal);
  const detected = Object.entries(signal.data ?? {}).filter(
    ([key]) => !isSame || data[key]?.source === "system",
  );
  return withDetected(data, Object.fromEntries(detected), now);
}

async function refresh(target: Target, change: Change, cause: CauseRecord | null) {
  const { signal } = target.observation;
  const { now } = target;
  const isNew = change.incident.signalKey !== signalKeyOf(signal);
  const data = dataAfter(change.incident, signal, now);
  const { causeKept } = await keepOrChangeCause(target, change, cause);
  if (!causeKept) return;
  change.set({ ...latest(target, change), data });
  moveStep(change, stepOf(signal, cause), now);
  if (signal.kind !== "problem" || !cause || !isNew) return;
  change.set(problemFields(signal, cause, now));
  await logPast(change, signal.history);
  change.log(SYSTEM, "detected", {
    data: { cause: cause.title, reason: reasonOf(signal) },
    at: now,
  });
}

/** A cause that support confirmed stays; the detector only says what it sees. */
async function keepOrChangeCause(target: Target, change: Change, cause: CauseRecord | null) {
  const { incident } = change;
  if (!cause || incident.confirmedCause !== null || incident.cause === cause.id) {
    return { causeKept: true };
  }
  if (!(await claim(change.qb, target, cause, change))) return { causeKept: false };
  applyCause(change, cause);
  change.set({ detectedCause: cause.id });
  return { causeKept: true };
}

const opens = (decision: Decision) => decision === "create" || decision === "replace";

/** Support moved it to another process: this detector only lets it go when the problem ends. */
const isAway = (holder: IncidentRecord, { process }: Target) => holder.process !== process.id;

async function letGo(qb: Quickben, holder: IncidentRecord, { kind }: Signal): Promise<Decision> {
  if (kind === "done") {
    await new Change(qb, holder).set({ detectionKey: null, signalKey: null }).save();
  }
  return "nothing";
}

async function causeFor(qb: Quickben, signal: Signal, id: string | null) {
  const cause = id ? await causeOf(qb, id) : null;
  if (signal.kind === "problem" && !cause) {
    throw new Error(`The catalog has no cause "${signal.cause}"`);
  }
  return cause;
}

/** A later run closes it, once the message leaves or the person has an answer. */
const mustStay = async (qb: Quickben, { id, deadlines }: IncidentRecord, now: Date) =>
  isPending(deadlines.response) || isLeaving(qb, id, now);

async function apply(qb: Quickben, target: Target, causeId: string | null): Promise<Decision> {
  const { process, observation, now } = target;
  const { signal } = observation;
  const holder = await incidentOf(qb, target, {
    detectionKey: { eq: detectionKeyOf(process.id, observation.track) },
  });
  if (holder && isAway(holder, target)) return letGo(qb, holder, signal);
  const decision = decide(holder, signal, now);
  if (holder && decision === "close" && (await mustStay(qb, holder, now))) return "nothing";
  const cause = await causeFor(qb, signal, causeId);
  const change = holder && new Change(qb, holder);
  if (decision === "replace") await change?.set({ detectionKey: null }).save();
  if (signal.kind === "problem" && cause && opens(decision)) {
    await create(qb, target, signal, cause);
  }
  if (!change || decision === "replace") return decision;
  if (decision === "reopen" && signal.kind === "problem" && cause) {
    await reopen(target, change, signal, cause);
  }
  if (decision === "refresh" || decision === "close") await refresh(target, change, cause);
  if (decision === "clear") change.set({ signalKey: null });
  if (decision === "close" && signal.kind === "done") {
    resolveIncident(change, SYSTEM, { type: "done", text: signal.summary }, now);
  }
  await change.save();
  return decision;
}

const sameFacts = (a: Facts, b: Facts) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => a[key] === b[key]);

function changes(holder: IncidentRecord | null, target: Target): boolean {
  const { signal, subject } = target.observation;
  if (holder && isTaken(holder, subject)) return true;
  if (holder && isAway(holder, target)) return signal.kind === "done";
  const decision = decide(holder, signal, target.now);
  if (decision !== "refresh" || !holder) return decision !== "nothing";
  return (
    holder.signalKey !== signalKeyOf(signal) ||
    (signal.step !== undefined && holder.step !== signal.step) ||
    !sameFacts(holder.facts, target.facts) ||
    Object.entries(dataAfter(holder, signal, target.now)).some(
      ([key, datum]) => holder.data[key] !== datum,
    ) ||
    Object.entries(personFields(subject, holder)).some(
      ([field, value]) => holder[field as keyof IncidentRecord] !== value,
    )
  );
}

function count(result: DetectionResult, decision: Decision) {
  if (opens(decision)) result.opened += 1;
  if (decision === "reopen") result.reopened += 1;
  if (decision === "close") result.closed += 1;
}

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300);

/** Ask the detectors of one process and bring its incidents up to date. */
export async function detectProcess(
  qb: Quickben,
  state: SupportState,
  process: SupportProcess,
  now: Date,
): Promise<DetectionResult> {
  const result: DetectionResult = {
    process: process.id,
    observed: 0,
    opened: 0,
    reopened: 0,
    closed: 0,
    failed: 0,
  };
  const followed = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { detectionKey: { startsWith: detectionKeyOf(process.id, "") } },
  });
  const holders = new Map(followed.map((incident) => [incident.detectionKey, incident]));
  const open = followed.flatMap(({ status, detectionKey }) =>
    detectionKey && status !== "resolved" ? [detectionKey.slice(process.id.length + 1)] : [],
  );
  const causes = await all<CauseRecord>(qb, CAUSES, { where: { process: { eq: process.id } } });
  const causeIds = new Map(causes.map(({ id, code }) => [code, id]));

  const fail = (error: unknown) => {
    result.failed += 1;
    result.error = messageOf(error);
  };
  for (const detect of detectorsOf(process)) {
    let observations: readonly Observation[] = [];
    try {
      observations = await detect({ now, open, qb });
    } catch (error) {
      fail(error);
    }
    result.observed += observations.length;
    for (const observation of observations) {
      const target = { process, observation, facts: cleanFacts(state, observation.facts), now };
      const key = detectionKeyOf(process.id, observation.track);
      if (!changes(holders.get(key) ?? null, target)) continue;
      const { signal } = observation;
      const causeId = signal.kind === "problem" ? (causeIds.get(signal.cause) ?? null) : null;
      try {
        count(result, await atomic(qb, (tx) => apply(tx, target, causeId)));
      } catch (error) {
        fail(error);
      }
    }
  }
  return result;
}

export async function detectAll(
  qb: Quickben,
  state: SupportState,
  now: Date,
): Promise<DetectionResult[]> {
  const results: DetectionResult[] = [];
  for (const process of state.processes.values()) {
    try {
      results.push(await detectProcess(qb, state, process, now));
    } catch (error) {
      results.push({
        process: process.id,
        observed: 0,
        opened: 0,
        reopened: 0,
        closed: 0,
        failed: 1,
        error: messageOf(error),
      });
    }
  }
  return results;
}
