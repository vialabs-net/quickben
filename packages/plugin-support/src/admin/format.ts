/** Times, deadlines and names as the screens write them. */
import { dateInTimeZone } from "@quickben/core";
import { clock } from "@quickben/plugin-templates/email/editor";

import { isSystem } from "./board";
import { supportMessages } from "./messages";

import type { SupportIcon } from "../options";
import type { Card, CauseInfo, SupportOptionsData } from "../schemas";
import type { AdminI18n } from "@quickben/admin/i18n";

export { clock, excerptOf, initials } from "@quickben/plugin-templates/email/editor";

const MINUTE = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;

export const minutesBetween = (from: Date, to: Date): number =>
  Math.round((to.getTime() - from.getTime()) / MINUTE);

export function dayOffset(i18n: AdminI18n, at: string | Date, now: Date): number {
  const [day, today] = [new Date(at), now].map((date) =>
    Date.parse(dateInTimeZone(date, i18n.timeZone)),
  );
  return Math.round(((day ?? 0) - (today ?? 0)) / (DAY * MINUTE));
}

const shortDay = (i18n: AdminI18n, at: string | Date) =>
  i18n.dateTime(at, { weekday: "short", day: "numeric", month: "short" });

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
  /** For a narrow column: "16:05", "6 min". */
  readonly short: string;
  readonly tone: "" | "now" | "bad";
  readonly title: string;
}

/** The moment that counts for a case: when it is due, when to look at it, when it closed. */
export function dueOf(
  i18n: AdminI18n,
  { processes }: Pick<SupportOptionsData, "processes">,
  card: Pick<Card, "process" | "severity" | "status" | "resolvedAt" | "deadline">,
  now: Date,
): Due {
  const { t } = i18n.scope(supportMessages);
  const { deadline } = card;
  if (card.status === "resolved") {
    const at = card.resolvedAt ?? now.toISOString();
    const text = dayOffset(i18n, at, now) === 0 ? clock(i18n, at) : shortDay(i18n, at);
    const title = t("due.closed", { moment: moment(i18n, at, now) });
    return { text, short: text, tone: "", title };
  }
  if (!deadline) return { text: "", short: "", tone: "", title: "" };
  const { kind, dueAt } = deadline;
  const left = minutesBetween(now, new Date(dueAt));
  const when = moment(i18n, dueAt, now);
  const isAboutApp = isSystem(processes, card.process);
  const name = t(kind === "firstResponse" && isAboutApp ? "deadline.take" : `deadline.${kind}`);
  const at =
    dayOffset(i18n, dueAt, now) === 0 ? clock(i18n, dueAt) : i18n.lower(dayName(i18n, dueAt, now));
  const titled = (title: string) =>
    card.severity === "high" ? `${t("flag.severity")}. ${title}` : title;
  if (left <= 0) {
    const text = t("due.late", { duration: duration(i18n, -left) });
    return { text, short: text, tone: "bad", title: titled(t("due.lateTitle", { name, when })) };
  }
  if (kind === "review") {
    return {
      text: t("due.review", { at }),
      short: capital(at),
      tone: "",
      title: titled(t("due.reviewTitle", { when })),
    };
  }
  const title = titled(t("due.title", { name, when }));
  if (left > HOUR) return { text: t("due.at", { at }), short: capital(at), tone: "", title };
  const short = duration(i18n, left);
  return { text: t("due.soon", { duration: short }), short, tone: "now", title };
}

/** "in 3 h", "it was 3 h ago": under the date of a deadline. */
export function distance(i18n: AdminI18n, at: string, now: Date): { text: string; late: boolean } {
  const { t } = i18n.scope(supportMessages);
  const left = minutesBetween(now, new Date(at));
  const text = duration(i18n, Math.abs(left));
  return { text: t(left <= 0 ? "time.past" : "time.in", { duration: text }), late: left <= 0 };
}

export const personName = ({ name, email, number }: Pick<Card, "name" | "email" | "number">) =>
  name ?? email ?? `#${String(number)}`;

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const firstName = (name: string | null): string => name?.trim().split(/\s+/)[0] ?? "";

export interface FactValue {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly icon: SupportIcon | null;
  readonly card: SupportOptionsData["facts"][number]["card"];
}

export function factValues(
  i18n: AdminI18n,
  { facts: definitions }: Pick<SupportOptionsData, "facts">,
  facts: Card["facts"],
): FactValue[] {
  return definitions.flatMap(({ key, label, values, card }) => {
    const value = facts[key];
    if (!value) return [];
    const known = Object.hasOwn(values, value) ? values[value] : undefined;
    return [
      {
        key,
        label: i18n.text(label),
        value: known ? i18n.text(known.label) : value,
        icon: known?.icon ?? null,
        card,
      },
    ];
  });
}

export interface Place {
  readonly icons: readonly SupportIcon[];
  readonly texts: readonly string[];
  readonly title: string;
}

/** What is known of where a case comes from: the icons, and the texts of the facts without one. */
export function placeOf(
  i18n: AdminI18n,
  options: Pick<SupportOptionsData, "facts" | "origins">,
  card: Pick<Card, "origin" | "facts">,
): Place {
  const origin = card.origin === null ? undefined : options.origins[card.origin];
  const facts = factValues(i18n, options, card.facts);
  const name = origin ? i18n.text(origin.label) : (card.origin ?? "");
  const icons = [origin?.icon, ...facts.map(({ icon }) => icon)].filter(
    (icon) => icon !== null && icon !== undefined,
  );
  const shown = facts.filter((fact) => fact.card === true);
  const others = facts.filter((fact) => fact.card === "fallback");
  const own = shown.filter(({ icon }) => icon === null).map(({ value }) => value);
  const texts = own.length > 0 ? own : others.map(({ label, value }) => `${label} ${value}`);
  return {
    icons: [...new Set(icons)].slice(0, 2),
    texts: icons.length === 0 && texts.length === 0 && name ? [name] : texts,
    title: [name, ...[...shown, ...others].map(({ label, value }) => `${label}: ${value}`)]
      .filter(Boolean)
      .join(", "),
  };
}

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

const isMarked = (line: string) => line.startsWith(">");

/** The line of the mail app that says who wrote what follows. It can take more than one. */
function isAttribution([start = "", ...rest]: readonly string[]): boolean {
  const text = [start, ...rest].join(" ");
  return (
    /^(?:On|El)\s(?:\p{L}+\.?,?\s){0,2}\d/u.test(start) &&
    !rest.some((line) => /^(?:On|El)\s/.test(line)) &&
    /\d:\d\d/.test(text) &&
    /\s(?:wrote|escribió):$/.test(text)
  );
}

/** Whether a text is only an earlier message. When it is not certain, it is not. */
export function isOnlyQuote(text: string): boolean {
  const lines = text.split("\n").flatMap((line) => line.trim() || []);
  const start = lines.findIndex(isMarked);
  const before = lines.slice(0, Math.max(0, start));
  return (
    start >= 0 &&
    lines.slice(start).every(isMarked) &&
    (before.length === 0 || isAttribution(before))
  );
}

/** How many cases have each value of the first fact that is known, the most common first. */
export function tallyOf(
  i18n: AdminI18n,
  { facts: definitions }: Pick<SupportOptionsData, "facts">,
  cards: readonly Pick<Card, "facts">[],
): (FactValue & { count: number })[] {
  const [values = []] = [
    ...definitions.slice(0, 1),
    ...definitions.filter(({ card }) => card === true),
    ...definitions.filter(({ card }) => card === "fallback"),
  ]
    .map((fact) => cards.flatMap(({ facts }) => factValues(i18n, { facts: [fact] }, facts)))
    .filter(({ length }) => length > 0);
  const unique = [...new Map(values.map((fact) => [fact.value, fact])).values()];
  return unique
    .map((fact) => ({ ...fact, count: values.filter(({ value }) => value === fact.value).length }))
    .toSorted((a, b) => b.count - a.count);
}

export const channelName = (
  i18n: AdminI18n,
  { label, format }: SupportOptionsData["channels"][number],
): string => (format === "email" ? i18n.lower(i18n.text(label)) : i18n.text(label));
