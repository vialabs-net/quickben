import { after, days, iso, minutes } from "./time";

import type { Severity } from "./process";
import type { Deadline, DeadlineKind, Deadlines, Status } from "./records";

export interface Clock {
  /** Milliseconds of a day of support. */
  readonly day: number;
  /** The moment `ms` of support time after `now`. */
  readonly after: (now: Date, ms: number) => Date;
}

export interface Terms {
  readonly firstResponseMinutes: number;
  readonly solutionMinutes: number;
}

export const startDeadlines = (terms: Terms, now: Date, clock: Clock): Deadlines => ({
  firstResponse: { dueAt: iso(clock.after(now, minutes(terms.firstResponseMinutes))) },
  solution: { dueAt: iso(clock.after(now, minutes(terms.solutionMinutes))) },
});

export const isPending = (deadline: Deadline | undefined): boolean =>
  deadline !== undefined && !deadline.metAt;

/**
 * The person wrote: an answer is due, counted from now or, when they already waited for one, from
 * then, also when it is late. It takes the place of the first answer.
 */
export function startResponse(
  { firstResponse, response, ...others }: Deadlines,
  { firstResponseMinutes }: Terms,
  now: Date,
  clock: Clock,
): Deadlines {
  const due = { dueAt: iso(clock.after(now, minutes(firstResponseMinutes))) };
  const soonest = [firstResponse, response].reduce<Deadline>(
    (found, next) => (next && !next.metAt && next.dueAt < found.dueAt ? next : found),
    due,
  );
  return {
    ...others,
    ...(firstResponse?.metAt ? { firstResponse } : {}),
    response: { ...soonest, startedAt: iso(now) },
  };
}

/** Whether the person wrote after `at` and has no answer. */
export const wroteAfter = ({ response }: Deadlines, at: string | null = null): boolean =>
  isPending(response) && (response?.startedAt ?? "") > (at ?? "");

/** The deadline of one that support reopens: a day of support. */
export const reopenedDeadlines = (now: Date, clock: Clock): Deadlines => ({
  solution: { dueAt: iso(clock.after(now, clock.day)) },
});

export const entriesOf = (deadlines: Deadlines) =>
  Object.entries(deadlines) as [DeadlineKind, Deadline][];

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
  const { startedAt } = deadlines.response ?? {};
  const next = startDeadlines(terms, from, clock);
  const fresh = entriesOf({
    ...next,
    // A lower severity counts from the opening, and an answer is due from the last message.
    ...(nearest && startedAt && next.firstResponse
      ? { response: { ...next.firstResponse, startedAt } }
      : {}),
  });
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

/** These answers did not arrive: what they met is due again, and there is nothing to wait for. */
export const undoAnswers = (
  deadlines: Deadlines,
  answers: readonly { readonly finishedAt: string | null }[],
): Deadlines =>
  Object.fromEntries(
    entriesOf(deadlines)
      .filter(([kind]) => kind !== "review")
      .map(([kind, { metAt, ...deadline }]) => [
        kind,
        metAt && !answers.some(({ finishedAt }) => finishedAt === metAt)
          ? { ...deadline, metAt }
          : deadline,
      ]),
  );

/** Mark the ones that passed, with who has to know. Returns them too, to record each one once. */
export function missDeadlines(
  deadlines: Deadlines,
  now: Date,
  tell?: Deadline["tell"],
): { deadlines: Deadlines; missed: { kind: DeadlineKind; dueAt: string }[] } {
  const missed = entriesOf(deadlines).flatMap(([kind, { dueAt, metAt, missedAt }]) =>
    !metAt && !missedAt && dueAt <= iso(now) ? [{ kind, dueAt }] : [],
  );
  const marked = missed.map(
    ({ kind }) =>
      [kind, { ...deadlines[kind], missedAt: iso(now), ...(tell && { tell }) }] as const,
  );
  return { deadlines: { ...deadlines, ...Object.fromEntries(marked) }, missed };
}

const earliest = (entries: [DeadlineKind, Deadline][]) =>
  entries.toSorted(([, a], [, b]) => a.dueAt.localeCompare(b.dueAt))[0];

export function nextDueAt(status: Status, deadlines: Deadlines): string | null {
  if (status === "resolved") return null;
  const pending = entriesOf(deadlines).filter(([, { metAt, missedAt }]) => !metAt && !missedAt);
  return earliest(pending)?.[1].dueAt ?? null;
}

export function currentDeadline(status: Status, deadlines: Deadlines, now: Date) {
  if (status === "resolved") return null;
  const first = earliest(entriesOf(deadlines).filter(([, { metAt }]) => !metAt));
  if (!first) return null;
  const [kind, { dueAt }] = first;
  return { kind, dueAt, overdue: dueAt <= iso(now) };
}
