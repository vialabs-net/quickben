const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();

/** `sv-SE` writes `2026-01-31 23:59:59`. */
function wallClock(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("sv-SE", {
      timeZone,
      dateStyle: "short",
      timeStyle: "medium",
    });
    formats.set(timeZone, format);
  }
  return format;
}

const startOfDay = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** True for a calendar day written `YYYY-MM-DD`. */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !dayPattern.test(value)) return false;
  // `2026-02-30` is read as March 2.
  return !Number.isNaN(startOfDay(value)) && addDays(value, 0) === value;
}

/** The calendar day of a moment in `timeZone`, as `YYYY-MM-DD`. Days are returned as they are. */
export function dayOf(value: string | number | Date, timeZone: string): string {
  if (isDay(value)) return value;
  return wallClock(timeZone).format(new Date(value)).slice(0, 10);
}

export function addDays(day: string, count: number): string {
  return new Date(startOfDay(day) + count * dayMs).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / dayMs);
}

/** How far the clocks of `timeZone` are ahead of UTC at a moment, in milliseconds. */
function offsetAt(time: number, timeZone: string): number {
  return Date.parse(`${wallClock(timeZone).format(time).replace(" ", "T")}Z`) - time;
}

/** The first moment of `day` in `timeZone`. Clocks that change at midnight repeat or skip an hour. */
function dayStart(day: string, timeZone: string): number {
  const utc = startOfDay(day);
  const before = utc - offsetAt(utc - dayMs, timeZone);
  const after = utc - offsetAt(utc + dayMs, timeZone);
  const first = Math.min(before, after);
  return dayOf(first, timeZone) === day ? first : Math.max(before, after);
}

/** The last second of `day` in `timeZone`, as a timestamp. */
export function dayEnd(day: string, timeZone: string): number {
  return dayStart(addDays(day, 1), timeZone) - 1000;
}

/** A moment as a timestamp. Of a day, its first moment in `timeZone`. */
export function timeOf(value: string, timeZone: string): number {
  return isDay(value) ? dayStart(value, timeZone) : Date.parse(value);
}

/** A period with an unknown start (`from`) or no end yet (`to`). ISO dates. */
export interface Period {
  from: string | null;
  to: string | null;
}

/** Where a period is at the end of a day. */
export type PeriodPhase = "current" | "ended" | "later";

/** Where `period` is at the end of `day`. It is over on the day of its `to`. */
export function phaseAt(period: Period, day: string, timeZone: string): PeriodPhase {
  if (period.from && dayOf(period.from, timeZone) > day) return "later";
  if (period.to && dayOf(period.to, timeZone) <= day) return "ended";
  return "current";
}
