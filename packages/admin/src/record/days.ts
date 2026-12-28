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
  return typeof value === "string" && dayPattern.test(value) && !Number.isNaN(startOfDay(value));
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

/** The last second of `day` in `timeZone`, as a timestamp. */
export function dayEnd(day: string, timeZone: string): number {
  const utc = Date.parse(`${day}T23:59:59Z`);
  const shown = Date.parse(`${wallClock(timeZone).format(utc).replace(" ", "T")}Z`);
  return utc - (shown - utc);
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
