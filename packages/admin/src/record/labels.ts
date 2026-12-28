import { isDay } from "./days";

import type { AdminI18n, DateInput } from "../i18n/translator";

const parts = { day: "numeric", month: "short", year: "numeric" } as const;

/** `31 Jan 2026` in the admin locale, without the dots some locales add to short months. */
export function dayLabel(value: DateInput, i18n: Pick<AdminI18n, "locale" | "timeZone">): string {
  const timeZone = isDay(value) ? "UTC" : i18n.timeZone;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(i18n.locale, { ...parts, timeZone })
    .format(date)
    .replaceAll(".", "");
}
