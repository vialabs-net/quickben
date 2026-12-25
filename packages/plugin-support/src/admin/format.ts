/** Times, deadlines and names as the screens write them. */
import { dateInTimeZone } from "@quickben/core";

import { supportMessages } from "./messages";

import type { SupportIcon } from "../options";
import type { Card, CauseInfo, SupportOptionsData } from "../schemas";
import type { AdminI18n } from "@quickben/admin/i18n";

const MINUTE = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;

export const minutesBetween = (from: Date, to: Date): number =>
  Math.round((to.getTime() - from.getTime()) / MINUTE);

export const clock = (i18n: AdminI18n, at: string | Date): string =>
  i18n.dateTime(at, { hour: "numeric", minute: "2-digit" });

/** Calendar days from today to `at`, in the time zone of support. */
export function dayOffset(i18n: AdminI18n, at: string | Date, now: Date): number {
  const [day, today] = [new Date(at), now].map((date) =>
    Date.parse(dateInTimeZone(date, i18n.timeZone)),
  );
  return Math.round(((day ?? 0) - (today ?? 0)) / (DAY * MINUTE));
}

const shortDay = (i18n: AdminI18n, at: string | Date) =>
  i18n.dateTime(at, { weekday: "short", day: "numeric", month: "short" });

/** "Today", "Yesterday", "Tomorrow" or the date. */
export function dayName(i18n: AdminI18n, at: string | Date, now: Date): string {
  const { t } = i18n.scope(supportMessages);
  const offset = dayOffset(i18n, at, now);
  if (offset === 0) return t("time.today");
  if (offset === 1) return t("time.tomorrow");
  if (offset === -1) return t("time.yesterday");
  return shortDay(i18n, at);
}

/** "today at 16:05". */
export const moment = (i18n: AdminI18n, at: string | Date, now: Date): string =>
  i18n.scope(supportMessages).t("time.moment", {
    day: i18n.lower(dayName(i18n, at, now)),
    time: clock(i18n, at),
  });

/** "6 min", "2 h 5 min", "3 d". */
export function duration(i18n: AdminI18n, minutes: number): string {
  const { t } = i18n.scope(supportMessages);
  if (minutes < HOUR) return t("time.minutes", { count: Math.max(0, Math.round(minutes)) });
  if (minutes >= DAY) return t("time.days", { count: Math.round(minutes / DAY) });
  const hours = t("time.hours", { count: Math.floor(minutes / HOUR) });
  const rest = Math.round(minutes % HOUR);
  return rest === 0 ? hours : `${hours} ${t("time.minutes", { count: rest })}`;
}

/** How long a cause takes, without false precision. */
export const typical = (i18n: AdminI18n, minutes: number): string =>
  duration(i18n, minutes < 90 ? minutes : Math.round(minutes / HOUR) * HOUR);

/** A term of a cause: "4 hours", "2 working days". */
export function term(i18n: AdminI18n, minutes: number, workday: number | null): string {
  const { t } = i18n.scope(supportMessages);
  const day = workday ?? DAY;
  if (minutes >= day && minutes % day === 0) {
    return t(workday === null ? "term.days" : "term.workdays", { count: minutes / day });
  }
  return minutes % HOUR === 0
    ? t("term.hours", { count: minutes / HOUR })
    : t("term.minutes", { count: minutes });
}

export interface Due {
  readonly text: string;
  readonly tone: "" | "now" | "bad";
  /** The whole sentence. */
  readonly title: string;
  readonly done: boolean;
}

/** The moment that counts for a case: when it is due, when to look at it, when it closed. */
export function dueOf(
  i18n: AdminI18n,
  { status, resolvedAt, deadline }: Pick<Card, "status" | "resolvedAt" | "deadline">,
  now: Date,
): Due {
  const { t } = i18n.scope(supportMessages);
  if (status === "resolved") {
    const at = resolvedAt ?? now.toISOString();
    const text = dayOffset(i18n, at, now) === 0 ? clock(i18n, at) : shortDay(i18n, at);
    return {
      text,
      tone: "",
      title: t("due.closed", { moment: moment(i18n, at, now) }),
      done: true,
    };
  }
  if (!deadline) return { text: "", tone: "", title: "", done: false };
  const { kind, dueAt } = deadline;
  const left = minutesBetween(now, new Date(dueAt));
  const offset = dayOffset(i18n, dueAt, now);
  const when = moment(i18n, dueAt, now);
  const name = t(`deadline.${kind}`);
  const day = offset === 1 ? t("time.tomorrow") : dayName(i18n, dueAt, now);
  const at = offset === 0 ? clock(i18n, dueAt) : i18n.lower(day);
  if (kind === "review" && left > 0) {
    return {
      text: t("due.review", { at }),
      tone: "",
      title: t("due.reviewTitle", { when }),
      done: false,
    };
  }
  if (left <= 0) {
    const text = t("due.late", { duration: duration(i18n, -left) });
    return { text, tone: "bad", title: t("due.lateTitle", { name, when }), done: false };
  }
  return {
    text: left <= HOUR ? t("due.soon", { duration: duration(i18n, left) }) : t("due.at", { at }),
    tone: left <= HOUR ? "now" : "",
    title: t("due.title", { name, when }),
    done: false,
  };
}

/** "3 h ago", "in 3 h": next to a deadline of the case. */
export function distance(i18n: AdminI18n, at: string, now: Date): { text: string; late: boolean } {
  const { t } = i18n.scope(supportMessages);
  const left = minutesBetween(now, new Date(at));
  const text = duration(i18n, Math.abs(left));
  return left <= 0
    ? { text: t("time.late", { duration: text }), late: true }
    : { text: t("time.in", { duration: text }), late: false };
}

export const firstName = (name: string | null): string => name?.trim().split(/\s+/)[0] ?? "";

export const initials = (name: string | null): string =>
  (name ?? "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();

export interface FactValue {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly icon: SupportIcon | null;
}

/** The facts of a case with the names the app gave them, in its order. */
export function factValues(
  i18n: AdminI18n,
  { facts: definitions }: Pick<SupportOptionsData, "facts">,
  facts: Card["facts"],
): FactValue[] {
  return definitions.flatMap(({ key, label, values }) => {
    const value = facts[key];
    if (!value) return [];
    const known = Object.hasOwn(values, value) ? values[value] : undefined;
    return [
      {
        key,
        label: i18n.text(label),
        value: known ? i18n.text(known.label) : value,
        icon: known?.icon ?? null,
      },
    ];
  });
}

export interface Place {
  readonly icons: readonly SupportIcon[];
  /** What the card says, e.g. the shop. The icons say the rest. */
  readonly texts: readonly string[];
  readonly title: string;
}

/** Where a case comes from: the icons of the origin and its facts, and the texts of the rest. */
export function placeOf(
  i18n: AdminI18n,
  options: Pick<SupportOptionsData, "facts" | "origins">,
  card: Pick<Card, "origin" | "facts">,
): Place {
  const origin = card.origin === null ? undefined : options.origins[card.origin];
  const facts = factValues(i18n, options, card.facts);
  const isShown = new Set(options.facts.filter((fact) => fact.card).map(({ key }) => key));
  const name = origin ? i18n.text(origin.label) : (card.origin ?? "");
  const icons = [origin?.icon, ...facts.map(({ icon }) => icon)].filter(
    (icon) => icon !== null && icon !== undefined,
  );
  const shown = facts.filter(({ key, icon }) => isShown.has(key) && icon === null);
  const texts = shown.map(({ value }) => value);
  return {
    icons: [...new Set(icons)].slice(0, 2),
    texts: icons.length === 0 && texts.length === 0 && name ? [name] : texts,
    title: [name, ...facts.map(({ label, value }) => `${label}: ${value}`)]
      .filter(Boolean)
      .join(", "),
  };
}

/** Where a cause happens, most cases first, by its anonymous facts. */
export function placesOf(
  i18n: AdminI18n,
  options: Pick<SupportOptionsData, "facts">,
  places: CauseInfo["places"],
) {
  return places.map(({ facts, count }) => {
    const [first, ...rest] = factValues(i18n, options, facts);
    return {
      key: JSON.stringify(facts),
      count,
      icon: first?.icon ?? null,
      name: first?.value ?? i18n.scope(supportMessages).t("fact.unknown"),
      detail: rest.map(({ value }) => value).join(", "),
    };
  });
}
