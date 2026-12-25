import { ConflictError, dateInTimeZone, NotFoundError } from "@quickben/core";

import { ensureCatalog } from "./catalog";
import { CAUSES, INCIDENTS } from "./collections";
import { SupportError } from "./errors";
import { invalid, processOf } from "./incidents";
import { stateOf, timeZoneOf } from "./options";
import { prefixOf } from "./process";
import {
  all,
  causeOf,
  changeIncident,
  first,
  openKeyOf,
  resolveIncident,
  SYSTEM,
  system,
} from "./store";
import { before, days, iso } from "./time";

import type { SupportState } from "./options";
import type { Resolver, Severity } from "./process";
import type { Actor, CauseRecord, IncidentRecord, SavedReply, StaffActor } from "./records";
import type { Quickben } from "@quickben/core";

/** A saved reply. Without an id, it is a new one. */
export type ReplyInput = Omit<SavedReply, "id"> & { readonly id?: string };

export interface CauseInput {
  readonly process: string;
  readonly step?: string | null;
  readonly title: string;
  readonly explanation?: string | null;
  readonly severity?: Severity;
  readonly firstResponseMinutes: number;
  readonly solutionMinutes: number;
  readonly requiredData?: string[];
  readonly resolver?: Resolver;
  readonly resolverName?: string | null;
  readonly replies?: readonly ReplyInput[];
  readonly knownSolution?: string | null;
}

function check(qb: Quickben, process: string, { step, requiredData }: Partial<CauseInput>) {
  const { steps } = processOf(qb, process);
  if (step && !steps.some(({ id }) => id === step)) {
    throw invalid("step", `No step "${step}" in "${process}"`);
  }
  const { data } = stateOf(qb);
  const unknown = requiredData?.find((key) => !Object.hasOwn(data, key));
  if (unknown !== undefined) throw invalid("requiredData", `No datum "${unknown}"`);
}

const withIds = <T extends Partial<CauseInput>>({ replies, ...fields }: T) => ({
  ...fields,
  ...(replies && {
    replies: replies.map(({ id, ...reply }) => ({ ...reply, id: id ?? crypto.randomUUID() })),
  }),
});

function codeOf(prefix: string, title: string, attempt: number): string {
  const words = title
    .normalize("NFD")
    .replaceAll(/\p{Mn}/gu, "")
    .toUpperCase()
    .split(/[^A-Z\d]+/)
    .filter((word) => word.length > 2)
    .slice(0, 4);
  return [
    prefix,
    ...(words.length > 0 ? words : ["CAUSE"]),
    ...(attempt > 1 ? [attempt] : []),
  ].join("-");
}

/** Add a cause to the catalog. Its code comes from the title. */
export async function createCause(qb: Quickben, input: CauseInput): Promise<CauseRecord> {
  check(qb, input.process, input);
  const prefix = prefixOf(processOf(qb, input.process));
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      const doc = await qb.create(
        CAUSES,
        { ...withIds(input), code: codeOf(prefix, input.title, attempt) },
        system,
      );
      return doc as unknown as CauseRecord;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new SupportError("title_taken", "Several causes have that title. Use another one");
}

async function findCause(qb: Quickben, id: string): Promise<CauseRecord> {
  const cause = await first<CauseRecord>(qb, CAUSES, { id: { eq: id } });
  if (!cause) throw new NotFoundError("The cause does not exist");
  return cause;
}

/** Edit a cause. Its code and its process never change. */
export async function updateCause(
  qb: Quickben,
  id: string,
  fields: Partial<Omit<CauseInput, "process">>,
): Promise<void> {
  const cause = await findCause(qb, id);
  if (cause.mergedInto) throw new SupportError("merged", "This cause was merged into another one");
  check(qb, cause.process, fields);
  await qb.update(CAUSES, id, withIds(fields), system);
}

/** Move an incident out of a cause that was merged. */
async function follow(qb: Quickben, id: string, actor: Actor): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    const { incident } = change;
    const into = await causeOf(change.qb, incident.cause);
    if (!into || into.id === incident.cause) return;
    const from = await findCause(change.qb, incident.cause);
    const isOpen = incident.status !== "resolved";
    const openKey = isOpen ? openKeyOf(incident.process, into.id, incident.subject) : null;
    const rival =
      openKey === null
        ? null
        : await first<IncidentRecord>(change.qb, INCIDENTS, { openKey: { eq: openKey } });
    const wasConfirmed = incident.confirmedCause !== null;
    change.set({ cause: into.id, ...(wasConfirmed ? { confirmedCause: into.id } : {}) });
    if (incident.detectedCause === from.id) change.set({ detectedCause: into.id });
    if (rival) {
      resolveIncident(change, SYSTEM, { type: "duplicate", number: rival.number }, new Date());
      return;
    }
    change.set({ openKey });
    if (isOpen) change.log(actor, "cause", { data: { from: from.title, cause: into.title } });
  });
}

/** Incidents left in a merged cause, by a run that opened them at the same time. */
export async function followMerges(qb: Quickben): Promise<void> {
  const merged = await all<CauseRecord>(qb, CAUSES, { where: { mergedInto: { exists: true } } });
  if (merged.length === 0) return;
  const behind = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { cause: { in: merged.map(({ id }) => id) } },
    select: ["id"],
  });
  for (const { id } of behind) await follow(qb, id, SYSTEM);
}

/**
 * Merge a cause into another one of its process. Its incidents and its replies move, and its
 * code keeps working in the detectors. Repeating the call finishes a merge that stopped half way.
 */
export async function mergeCauses(
  qb: Quickben,
  fromId: string,
  intoId: string,
  actor: StaffActor,
): Promise<{ moved: number }> {
  if (fromId === intoId) throw invalid("into", "Choose another cause");
  await qb.transaction(async (tx) => {
    // Writing first takes the lock of both rows, so a merge the other way round waits here and
    // then reads this one.
    for (const id of [fromId, intoId].sort((a, b) => a.localeCompare(b))) {
      await tx.update(CAUSES, id, {}, system);
    }
    const from = await findCause(tx, fromId);
    const into = await findCause(tx, intoId);
    if (from.mergedInto === into.id) return;
    if (from.process !== into.process) {
      throw new SupportError("other_process", "Merge causes of the same process only");
    }
    if (from.mergedInto || into.mergedInto) {
      throw new SupportError("merged", "One of the causes was already merged");
    }
    if (from.unclassified || into.unclassified) {
      throw new SupportError("unclassified", "The unclassified cause cannot be merged");
    }
    await tx.update(CAUSES, from.id, { mergedInto: into.id }, system);
    const replies = [...into.replies, ...from.replies];
    const knownSolution = into.knownSolution ?? from.knownSolution;
    await tx.update(CAUSES, into.id, { replies, knownSolution }, system);
  });
  const incidents = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { cause: { eq: fromId } },
    select: ["id"],
  });
  for (const { id } of incidents) await follow(qb, id, actor);
  return { moved: incidents.length };
}

export interface CauseCounts {
  readonly open: number;
  /** Open, and nobody wrote to the person yet. */
  readonly unanswered: number;
  /** Opened in the last 30 days, and in the 30 before. */
  readonly recent: number;
  readonly previous: number;
  /** Median from opening to closing, in minutes, of the ones closed in the last 90 days. */
  readonly medianMinutes: number | null;
  /** How many the median counts. */
  readonly resolved: number;
  /** Incidents with a detected cause that support confirmed or changed, and how many matched. */
  readonly reviewed: number;
  readonly matched: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

const minutesBetween = (from: string, to: string) =>
  (new Date(to).getTime() - new Date(from).getTime()) / 60_000;

function countsOf(incidents: readonly IncidentRecord[], now: Date): CauseCounts {
  const month = iso(before(now, days(30)));
  const twoMonths = iso(before(now, days(60)));
  const open = incidents.filter(({ status }) => status !== "resolved");
  const times = incidents.flatMap(({ openedAt, resolvedAt, resolution }) =>
    resolvedAt && resolution?.type !== "erased" ? [minutesBetween(openedAt, resolvedAt)] : [],
  );
  const reviewed = incidents.filter(
    ({ detectedCause, confirmedCause }) => detectedCause !== null && confirmedCause !== null,
  );
  return {
    open: open.length,
    unanswered: open.filter(({ deadlines }) => !deadlines.firstResponse?.metAt).length,
    recent: incidents.filter(({ openedAt }) => openedAt >= month).length,
    previous: incidents.filter(({ openedAt }) => openedAt >= twoMonths && openedAt < month).length,
    medianMinutes: median(times),
    resolved: times.length,
    reviewed: reviewed.length,
    matched: reviewed.filter(
      ({ detectedCause, confirmedCause }) => detectedCause === confirmedCause,
    ).length,
  };
}

const DAYS = 30;
const PLACES = 8;
const SOLUTIONS = 12;

/** Cases of each of the last 30 days, today last. */
function byDay(incidents: readonly IncidentRecord[], now: Date, timeZone: string) {
  const dates = Array.from({ length: DAYS }, (_, index) =>
    dateInTimeZone(before(now, days(DAYS - 1 - index)), timeZone),
  );
  const opened = incidents.map(({ openedAt }) => dateInTimeZone(openedAt, timeZone));
  return dates.map((date) => ({ date, count: opened.filter((day) => day === date).length }));
}

/** Most frequent first. */
function tally(keys: readonly string[]): { key: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts]
    .map(([key, count]) => ({ key, count }))
    .toSorted((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** The anonymous facts of the board, over the last 30 days, e.g. a platform and a version. */
function placesOf(state: SupportState, incidents: readonly IncidentRecord[], now: Date) {
  const keys = Object.keys(state.facts).filter((key) => {
    const { anonymous, card, filter } = state.facts[key] ?? {};
    return anonymous && (card === true || filter === true);
  });
  const month = iso(before(now, days(30)));
  const places = incidents
    .filter(({ openedAt }) => openedAt >= month)
    .map(({ facts }) => keys.flatMap((key) => (facts[key] ? [[key, facts[key]]] : [])))
    .filter((entries) => entries.length > 0);
  return tally(places.map((entries) => JSON.stringify(entries)))
    .slice(0, PLACES)
    .map(({ key, count }) => ({
      facts: Object.fromEntries(JSON.parse(key) as [string, string][]),
      count,
    }));
}

const figuresOf = (qb: Quickben, incidents: readonly IncidentRecord[], now: Date) => ({
  counts: countsOf(incidents, now),
  days: byDay(incidents, now, timeZoneOf(qb)),
  places: placesOf(stateOf(qb), incidents, now),
});

/** The id of the cause each cause stands for, following merges. */
function targetsOf(causes: readonly CauseRecord[]): (id: string) => string {
  const byId = new Map(causes.map((cause) => [cause.id, cause]));
  return (id) => {
    let target = id;
    for (let hop = 0; hop < 50; hop += 1) target = byId.get(target)?.mergedInto ?? target;
    return target;
  };
}

/** The incidents the figures count: open, or of the last 90 days. */
const counted = (now: Date) => ({
  or: [{ status: { ne: "resolved" } }, { openedAt: { gte: iso(before(now, days(90))) } }],
});

/** The catalog, without merged causes, with the figures of each cause. */
export async function listCauses(qb: Quickben, now = new Date()) {
  const state = stateOf(qb);
  await ensureCatalog(qb, state);
  const causes = await all<CauseRecord>(qb, CAUSES, { sort: "createdAt" });
  const targetOf = targetsOf(causes);
  const incidents = await all<IncidentRecord>(qb, INCIDENTS, { where: counted(now) });
  const byCause = new Map<string, IncidentRecord[]>();
  for (const incident of incidents) {
    const target = targetOf(incident.cause);
    const group = byCause.get(target);
    if (group) group.push(incident);
    else byCause.set(target, [incident]);
  }
  return causes
    .filter(({ mergedInto, process }) => !mergedInto && state.processes.has(process))
    .map((cause) => ({ ...cause, ...figuresOf(qb, byCause.get(cause.id) ?? [], now) }));
}

/** One cause with its figures, how its cases were solved and how often each reply was sent. */
export async function readCause(qb: Quickben, id: string, now = new Date()) {
  const cause = await causeOf(qb, id);
  if (!cause) throw new NotFoundError("The cause does not exist");
  const causes = await all<CauseRecord>(qb, CAUSES, { select: ["code", "mergedInto"] });
  const targetOf = targetsOf(causes);
  const merged = causes.filter((other) => other.id !== cause.id && targetOf(other.id) === cause.id);
  const where = { cause: { in: [cause.id, ...merged.map((other) => other.id)] } };
  const [incidents, every] = await Promise.all([
    all<IncidentRecord>(qb, INCIDENTS, { where: { ...where, ...counted(now) } }),
    all<IncidentRecord>(qb, INCIDENTS, { where, select: ["resolution", "usedReplies"] }),
  ]);
  const uses = tally(every.flatMap(({ usedReplies }) => usedReplies));
  return {
    ...cause,
    ...figuresOf(qb, incidents, now),
    replies: cause.replies.map((reply) => ({
      ...reply,
      uses: uses.find(({ key }) => key === reply.id)?.count ?? 0,
    })),
    solutions: tally(every.flatMap(({ resolution }) => resolution?.text ?? []))
      .slice(0, SOLUTIONS)
      .map(({ key: text, count }) => ({ text, count })),
    /** Codes of the causes merged into this one. */
    codes: merged.map(({ code }) => code),
  };
}
