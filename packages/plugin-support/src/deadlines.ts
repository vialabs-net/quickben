import { after, days, iso, minutes } from "./time";

import type { Severity } from "./process";
import type { Deadline, DeadlineKind, Deadlines, Status } from "./records";

/** Counts support time. */
export interface Clock {
  /** Milliseconds of a day of support. */
  readonly day: number;
  /** The moment `ms` of support time after `now`. */
  readonly after: (now: Date, ms: number) => Date;
}

/** Minutes of support time to answer and to solve. */
export interface Terms {
  readonly firstResponseMinutes: number;
  readonly solutionMinutes: number;
}

/** The deadlines of an incident that opens. */
export const startDeadlines = (terms: Terms, now: Date, clock: Clock): Deadlines => ({
  firstResponse: { dueAt: iso(clock.after(now, minutes(terms.firstResponseMinutes))) },
  solution: { dueAt: iso(clock.after(now, minutes(terms.solutionMinutes))) },
});

/** The deadline of one that support reopens: a day of support. */
export const reopenedDeadlines = (now: Date, clock: Clock): Deadlines => ({
  solution: { dueAt: iso(clock.after(now, clock.day)) },
});

const URGENCY: readonly Severity[] = ["low", "normal", "high"];
export const isMoreUrgent = (next: Severity, current: Severity): boolean =>
  URGENCY.indexOf(next) > URGENCY.indexOf(current);

/**
 * The deadlines with other terms, counted from `from`. With `nearest`, one that was due sooner
 * stays.
 */
export function retime(
  deadlines: Deadlines,
  terms: Terms,
  {
    from,
    clock,
    nearest,
  }: { readonly from: Date; readonly clock: Clock; readonly nearest: boolean },
): Deadlines {
  const fresh = Object.entries(startDeadlines(terms, from, clock)) as [DeadlineKind, Deadline][];
  return {
    ...deadlines,
    ...Object.fromEntries(
      fresh.filter(([kind, { dueAt }]) => {
        const current = deadlines[kind];
        return current && !current.metAt && !(nearest && current.dueAt <= dueAt);
      }),
    ),
  };
}

/** When to look again at a case that waits for the person. */
export const reviews = ["today", "tomorrow", "two_days", "week"] as const;
export type Review = (typeof reviews)[number];

export const reviewAt = (review: Review, now: Date, clock: Clock): Date =>
  ({
    today: () => clock.after(now, minutes(4 * 60)),
    tomorrow: () => clock.after(now, clock.day),
    two_days: () => clock.after(now, 2 * clock.day),
    week: () => after(now, days(7)),
  })[review]();

/** Wait for the person. Without `review`, until tomorrow, or later today when the case is due before. */
export function startReview(
  deadlines: Deadlines,
  now: Date,
  clock: Clock,
  review?: Review,
): Deadlines {
  const { solution } = deadlines;
  const tomorrow = iso(reviewAt("tomorrow", now, clock));
  const isLate = solution && !solution.metAt && solution.dueAt < tomorrow;
  const at = reviewAt(review ?? (isLate ? "today" : "tomorrow"), now, clock);
  return { ...deadlines, review: { dueAt: iso(at) } };
}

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
