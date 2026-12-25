import { dateInTimeZone, zonedTimeToUtc } from "@quickben/core";

import { after } from "./time";

/** When support works. Deadlines only run in these hours. */
export interface WorkingHours {
  /** 1 is Monday and 7 is Sunday. */
  readonly days: readonly number[];
  /** `HH:mm`, in the time zone of the config. */
  readonly from: string;
  readonly to: string;
  /** Dates without support, `YYYY-MM-DD`. */
  readonly holidays?: readonly string[];
}

const DAY = 24 * 60;
/** Days searched for enough working time. */
const HORIZON = 730;

const minuteOf = (time: string): number => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
};

/** Minutes of a day of support: a deadline of one day takes this long. */
export const workdayMinutes = (hours: WorkingHours | undefined): number =>
  hours ? minuteOf(hours.to) - minuteOf(hours.from) : DAY;

export const areValid = ({ days, from, to }: WorkingHours): boolean =>
  days.length > 0 &&
  days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) &&
  [from, to].every((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) &&
  minuteOf(from) < minuteOf(to);

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const nextDate = (date: string) =>
  new Date(noon(date).getTime() + DAY * 60_000).toISOString().slice(0, 10);

/** The moment `ms` of working time after `start`. Without `hours`, support never closes. */
export function dueAfter(
  start: Date,
  ms: number,
  hours: WorkingHours | undefined,
  timeZone: string,
): Date {
  if (!hours) return after(start, ms);
  const { days, from, to, holidays = [] } = hours;
  const at = (date: string, time: string) =>
    new Date(zonedTimeToUtc(`${date}T${time}`, timeZone) ?? start).getTime();
  let left = ms;
  let date = dateInTimeZone(start, timeZone);
  for (let day = 0; day < HORIZON; day += 1) {
    if (days.includes(noon(date).getUTCDay() || 7) && !holidays.includes(date)) {
      const opens = Math.max(at(date, from), start.getTime());
      const open = Math.max(0, at(date, to) - opens);
      if (left <= open) return new Date(opens + left);
      left -= open;
    }
    date = nextDate(date);
  }
  return after(start, ms);
}
