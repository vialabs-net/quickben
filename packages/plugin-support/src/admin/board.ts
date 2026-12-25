/** What the board shows for a query, without anything of the browser. */
import { plainText } from "./search";

import type { Card, SupportOptionsData } from "../schemas";

export const scopes = ["open", "mine", "free", "overdue", "resolved"] as const;
export type Scope = (typeof scopes)[number];
export const sorts = ["due", "newest", "name"] as const;
export type Sort = (typeof sorts)[number];

export type Filters = Readonly<Record<string, readonly string[]>>;

export interface BoardQuery {
  /** Id of a process, or `all`. */
  readonly process: string;
  readonly scope: Scope;
  readonly view: "board" | "list";
  readonly search: string;
  readonly filters: Filters;
}

export const ALL = "all";
/** The value of a filter for the cases without that fact, cause or person. */
export const NONE = "-";
const FILTER = "f.";

const isScope = (value: string | null): value is Scope =>
  scopes.some((scope) => scope === (value ?? ""));

export function parseQuery(params: URLSearchParams): BoardQuery {
  const scope = params.get("scope");
  const names = [...new Set(params.keys())].filter((name) => name.startsWith(FILTER));
  return {
    process: params.get("process") ?? ALL,
    scope: isScope(scope) ? scope : "open",
    view: params.get("view") === "list" ? "list" : "board",
    search: params.get("q") ?? "",
    filters: Object.fromEntries(
      names.map((name) => [name.slice(FILTER.length), params.getAll(name)]),
    ),
  };
}

export function formatQuery({ process, scope, view, search, filters }: BoardQuery): string {
  const params = new URLSearchParams();
  if (process !== ALL) params.set("process", process);
  if (scope !== "open") params.set("scope", scope);
  if (view !== "board") params.set("view", view);
  if (search.trim()) params.set("q", search);
  for (const [name, values] of Object.entries(filters)) {
    for (const value of values) params.append(`${FILTER}${name}`, value);
  }
  const text = params.toString();
  return text && `?${text}`;
}

const isOpen = ({ status }: Card) => status !== "resolved";

const inScope: Readonly<Record<Scope, (card: Card, user: string) => boolean>> = {
  open: () => true,
  mine: (card, user) => isOpen(card) && card.assignee?.id === user,
  free: (card) => isOpen(card) && card.assignee === null,
  overdue: (card) => card.deadline?.overdue ?? false,
  resolved: (card) => !isOpen(card),
};

/** The value of a card in a filter: a fact, or `origin`, `assignee` and `cause`. */
export function filterValue(card: Card, name: string): string {
  if (name === "origin") return card.origin ?? NONE;
  if (name === "assignee") return card.assignee?.id ?? NONE;
  if (name === "cause") return card.cause.unclassified ? NONE : card.cause.id;
  return card.facts[name] ?? NONE;
}

export const filterNames = ({ facts }: Pick<SupportOptionsData, "facts">): string[] => [
  "origin",
  ...facts.filter(({ filter }) => filter).map(({ key }) => key),
  "assignee",
  "cause",
];

export const hasFilters = ({ filters }: Pick<BoardQuery, "filters">): boolean =>
  Object.values(filters).some((values) => values.length > 0);

export function toggleFilter(filters: Filters, name: string, value: string): Filters {
  const values = filters[name] ?? [];
  const next = values.includes(value)
    ? values.filter((entry) => entry !== value)
    : [...values, value];
  const others = Object.entries(filters).filter(([other]) => other !== name);
  return Object.fromEntries(next.length === 0 ? others : [...others, [name, next]]);
}

const searchText = (card: Card): string =>
  plainText(
    [
      String(card.number),
      card.name,
      card.email,
      card.summary,
      card.cause.title,
      ...Object.values(card.facts),
      ...card.terms,
    ].join(" "),
  );

export function visibleCards(
  cards: readonly Card[],
  { process, scope, search, filters }: BoardQuery,
  user: string,
): Card[] {
  const words = plainText(search).split(" ").filter(Boolean);
  return cards.filter(
    (card) =>
      (process === ALL || card.process === process) &&
      inScope[scope](card, user) &&
      Object.entries(filters).every(
        ([name, values]) => values.length === 0 || values.includes(filterValue(card, name)),
      ) &&
      (words.length === 0 || words.every((word) => searchText(card).includes(word))),
  );
}

const LAST = "9";
const byDue = (a: Card, b: Card) => {
  if (a.resolvedAt && b.resolvedAt) return b.resolvedAt.localeCompare(a.resolvedAt);
  return (a.deadline?.dueAt ?? LAST).localeCompare(b.deadline?.dueAt ?? LAST);
};
const order: Readonly<Record<Sort, (a: Card, b: Card) => number>> = {
  due: byDue,
  newest: (a, b) => b.openedAt.localeCompare(a.openedAt),
  name: (a, b) => (a.name ?? "").localeCompare(b.name ?? "") || byDue(a, b),
};

export const sortCards = (cards: readonly Card[], sort: Sort): Card[] =>
  cards.toSorted(order[sort]);

/** A card of the board: one case, or several people stopped by the same cause. */
export interface Tile {
  readonly id: string;
  readonly cards: readonly [Card, ...Card[]];
  readonly isGroup: boolean;
}

/** People with the same cause and status before they are shown as one card. */
const GROUP_FROM = 3;

/**
 * The tiles of a column. Cases with the same cause become one, in the place of the first,
 * except the causes in `apart`.
 */
export function tilesOf(
  cards: readonly Card[],
  { group, apart }: { readonly group: boolean; readonly apart: ReadonlySet<string> },
): Tile[] {
  const seen = new Set<string>();
  return cards.flatMap((card): Tile[] => {
    if (seen.has(card.id)) return [];
    const canGroup = group && isOpen(card) && !card.cause.unclassified && !apart.has(card.cause.id);
    const same = canGroup
      ? cards.filter(({ cause, status }) => cause.id === card.cause.id && status === card.status)
      : [];
    if (same.length < GROUP_FROM) return [{ id: card.id, cards: [card], isGroup: false }];
    for (const { id } of same) seen.add(id);
    const [first = card, ...rest] = same;
    return [
      { id: `group:${card.cause.id}:${card.status}`, cards: [first, ...rest], isGroup: true },
    ];
  });
}

/** Cases of a cause opened in the last hours, when they are more than what is usual in a day. */
export function risingCount(cards: readonly Card[], usualPerDay: number, now: Date): number {
  const from = new Date(now.getTime() - RISING_HOURS * 3_600_000).toISOString();
  const recent = cards.filter(({ openedAt }) => openedAt >= from).length;
  return recent >= GROUP_FROM && recent > usualPerDay ? recent : 0;
}
export const RISING_HOURS = 3;

export type Flag =
  | { readonly kind: "undelivered" | "severity" | "unclassified" | "alone" }
  | { readonly kind: "fact"; readonly key: string };

/** What changes the priority of a case. At most two. */
export function flagsOf(card: Card): Flag[] {
  const flags: Flag[] = [];
  if (isOpen(card)) {
    if (card.undelivered) flags.push({ kind: "undelivered" });
    if (card.severity === "high") flags.push({ kind: "severity" });
    if (card.cause.unclassified) flags.push({ kind: "unclassified" });
    for (const key of card.warnings) flags.push({ kind: "fact", key });
  } else if (card.closedAlone) flags.push({ kind: "alone" });
  return flags.slice(0, 2);
}
