import { after, iso, minutes } from "./time";

import type { CauseRecord, Deadline, DeadlineKind, Deadlines, Status } from "./records";

/** The moment `ms` of support time after `now`. */
export type Clock = (now: Date, ms: number) => Date;

/** The deadlines of an incident that opens or reopens. */
export const startDeadlines = (
  cause: Pick<CauseRecord, "firstResponseMinutes" | "solutionMinutes">,
  now: Date,
  clock: Clock,
): Deadlines => ({
  firstResponse: { dueAt: iso(clock(now, minutes(cause.firstResponseMinutes))) },
  solution: { dueAt: iso(clock(now, minutes(cause.solutionMinutes))) },
});

export const startReview = (deadlines: Deadlines, reviewMs: number, now: Date): Deadlines => ({
  ...deadlines,
  review: { dueAt: iso(after(now, reviewMs)) },
});

const entriesOf = (deadlines: Deadlines) => Object.entries(deadlines) as [DeadlineKind, Deadline][];

/** Mark these deadlines as met, all of them by default. */
export function meetDeadlines(
  deadlines: Deadlines,
  now: Date,
  kinds?: readonly DeadlineKind[],
): Deadlines {
  return Object.fromEntries(
    entriesOf(deadlines).map(([kind, deadline]) => [
      kind,
      deadline.metAt || (kinds && !kinds.includes(kind))
        ? deadline
        : { ...deadline, metAt: iso(now) },
    ]),
  );
}

/** Mark the ones that passed. Returns them too, to record each one once. */
export function missDeadlines(
  deadlines: Deadlines,
  now: Date,
): { deadlines: Deadlines; missed: { kind: DeadlineKind; dueAt: string }[] } {
  const missed = entriesOf(deadlines).flatMap(([kind, { dueAt, metAt, missedAt }]) =>
    !metAt && !missedAt && dueAt <= iso(now) ? [{ kind, dueAt }] : [],
  );
  const marked = missed.map(({ kind, dueAt }) => [kind, { dueAt, missedAt: iso(now) }] as const);
  return { deadlines: { ...deadlines, ...Object.fromEntries(marked) }, missed };
}

const earliest = (entries: [DeadlineKind, Deadline][]) =>
  entries.toSorted(([, a], [, b]) => a.dueAt.localeCompare(b.dueAt))[0];

/** When the next deadline passes: the value of the `dueAt` field. */
export function nextDueAt(status: Status, deadlines: Deadlines): string | null {
  if (status === "resolved") return null;
  const pending = entriesOf(deadlines).filter(([, { metAt, missedAt }]) => !metAt && !missedAt);
  return earliest(pending)?.[1].dueAt ?? null;
}

/** The deadline to show: the first one to meet, passed or not. */
export function currentDeadline(status: Status, deadlines: Deadlines, now: Date) {
  if (status === "resolved") return null;
  const first = earliest(entriesOf(deadlines).filter(([, { metAt }]) => !metAt));
  if (!first) return null;
  const [kind, { dueAt }] = first;
  return { kind, dueAt, overdue: dueAt <= iso(now) };
}
