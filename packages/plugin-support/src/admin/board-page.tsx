"use client";

import { Kanban } from "@quickben/admin/kanban";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ClockAlert,
  CloudOff,
  Columns3,
  Ellipsis,
  List,
  ListFilter,
  Mail,
  MailX,
  Plus,
  Search,
  Settings2,
  Tags,
  TrendingUp,
  Ungroup,
  X,
} from "lucide-react";
import { useState } from "react";

import { statuses } from "../records";

import { useBoard, useCauses } from "./api";
import {
  ALL,
  filterNames,
  filterValue,
  flagsOf,
  formatQuery,
  hasFilters,
  NONE,
  parseQuery,
  RISING_HOURS,
  risingCount,
  scopes,
  sortCards,
  sorts,
  tilesOf,
  toggleFilter,
  visibleCards,
} from "./board";
import { Go, useGo, useNow, useOptions, usePreference, useRoute, useText } from "./context";
import { NewIncidentDialog, ReopenDialog, ResolveDialog } from "./dialogs";
import { factValues, firstName, placeOf } from "./format";
import { line, PlaceIcon, StatusIcon } from "./icons";
import { Menu, MenuItem, MenuSwitch } from "./menu";
import { useCaseOperations } from "./operations";
import { ActionButton, Avatar, buttonLook, CardPlace, classes, DueText, Empty } from "./parts";

import type { Status } from "../records";
import type { Card, ProcessInfo } from "../schemas";
import type { BoardQuery, Flag, Tile } from "./board";
import type { SupportText } from "./context";

/** Most tiles of a column. The rest are in the list. */
const PER_COLUMN = 20;

interface Column {
  readonly id: string;
  readonly title: string;
  readonly status: Status;
  readonly rule: string | null;
  readonly items: readonly Tile[];
  readonly total: number;
  readonly hasMore: boolean;
}

export function FlagChip({ flag, card }: Readonly<{ flag: Flag; card: Card }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  if (flag.kind === "fact") {
    const fact = factValues(i18n, options, card.facts).find(({ key }) => key === flag.key);
    return fact ? (
      <span className="qbs-chip">
        {fact.label} {fact.value}
      </span>
    ) : null;
  }
  const tones = { undelivered: "bad", severity: "now", unclassified: "hollow", alone: "" };
  return (
    <span className="qbs-chip" data-tone={tones[flag.kind]}>
      {flag.kind === "undelivered" && <MailX {...line(13)} />}
      {t(`flag.${flag.kind}`)}
    </span>
  );
}

/** What the person said, until someone knows the cause. */
export const causeText = (
  t: SupportText,
  { cause, summary }: Pick<Card, "cause" | "summary">,
): string => (cause.unclassified && summary ? t("text.quote", { text: summary }) : cause.title);

const personText = ({ name, email, number }: Pick<Card, "name" | "email" | "number">): string =>
  name ?? email ?? `#${String(number)}`;

function SingleTile({
  card,
  now,
  showStatus,
}: Readonly<{ card: Card; now: Date; showStatus: boolean }>) {
  const { t } = useText();
  const flags = flagsOf(card);
  return (
    <>
      <span className="qbs-tile-top">
        <strong>{personText(card)}</strong>
        <DueText card={card} now={now} />
      </span>
      <span className="qbs-tile-cause">{causeText(t, card)}</span>
      {flags.length > 0 && (
        <span className="qbs-tile-flags">
          {flags.map((flag) => (
            <FlagChip key={flag.kind === "fact" ? flag.key : flag.kind} flag={flag} card={card} />
          ))}
        </span>
      )}
      <span className="qbs-tile-foot">
        <CardPlace card={card} />
        <span className="qbs-tile-people">
          {showStatus && card.status !== "resolved" && (
            <span role="img" aria-label={t(`status.${card.status}`)}>
              <StatusIcon status={card.status} size={15} />
            </span>
          )}
          {(card.status !== "resolved" || card.assignee) && (
            <Avatar name={card.assignee ? (card.assignee.name ?? "") : null} />
          )}
        </span>
      </span>
    </>
  );
}

const NAMES = 3;

function GroupTile({ tile, now, usual }: Readonly<{ tile: Tile; now: Date; usual: number }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const { cards } = tile;
  const names = cards.slice(0, NAMES).map((card) => firstName(card.name) || personText(card));
  const more = cards.length - names.length;
  const rising = risingCount(cards, usual, now);
  const counts = new Map<string, { count: number; card: Card }>();
  for (const card of cards) {
    const { icons, title } = placeOf(i18n, { ...options, facts: options.facts.slice(0, 1) }, card);
    const key = icons.at(-1) ?? title;
    const known = counts.get(key);
    counts.set(key, { card, count: (known?.count ?? 0) + 1 });
  }
  const places = [...counts.values()].toSorted((a, b) => b.count - a.count).slice(0, 2);
  return (
    <>
      <span className="qbs-tile-top qbs-stack">
        <strong>{cards[0].cause.title}</strong>
        <DueText card={cards[0]} now={now} />
      </span>
      <span className="qbs-tile-cause">
        {i18n.list([...names, ...(more > 0 ? [t("group.more", { count: more })] : [])])}
      </span>
      {rising > 0 && (
        <span className="qbs-tile-flags">
          <span
            className="qbs-chip"
            data-tone="now"
            title={t("flag.risingTitle", { count: rising, hours: RISING_HOURS })}
          >
            <TrendingUp {...line(13)} />
            {t("flag.rising")}
          </span>
        </span>
      )}
      <span className="qbs-tile-foot">
        <span className="qbs-from">
          {places.map(({ card, count }) => {
            const facts = factValues(i18n, options, card.facts);
            const fact = facts.find(({ icon }) => icon !== null) ?? facts[0];
            return (
              fact && (
                <span key={fact.value} className="qbs-tally">
                  {fact.icon && <PlaceIcon name={fact.icon} />}
                  {fact.value} <b>{count}</b>
                </span>
              )
            );
          })}
        </span>
        <span className="qbs-count">{cards.length}</span>
      </span>
    </>
  );
}

function CaseMenu({
  card,
  onMove,
}: Readonly<{ card: Card; onMove: (card: Card, status: Status) => void }>) {
  const { t } = useText();
  const { staff, user } = useOptions();
  const { assign } = useCaseOperations();
  const others = staff.toSorted((a, b) => Number(b.id === user.id) - Number(a.id === user.id));
  return (
    <Menu
      label={t("case.options", { person: personText(card) })}
      className="qbs-icon-btn"
      align="end"
      button={<Ellipsis {...line(17)} />}
    >
      {(close) => (
        <>
          <h3>{t("case.moveTo")}</h3>
          {statuses
            .filter((status) => status !== card.status)
            .map((status) => (
              <MenuItem
                key={status}
                icon={<StatusIcon status={status} size={15} />}
                onSelect={() => {
                  close();
                  onMove(card, status);
                }}
              >
                {status === "resolved" ? t("action.resolveMore") : t(`status.${status}`)}
              </MenuItem>
            ))}
          {card.status !== "resolved" && (
            <>
              <hr />
              <h3>{t("case.assignee")}</h3>
              {others
                .filter(({ id }) => id !== card.assignee?.id)
                .map(({ id, name }) => (
                  <MenuItem
                    key={id}
                    icon={<Avatar name={name} small />}
                    onSelect={() => {
                      close();
                      void assign(card, id);
                    }}
                  >
                    {id === user.id ? t("action.take") : name}
                  </MenuItem>
                ))}
            </>
          )}
        </>
      )}
    </Menu>
  );
}

function GroupMenu({ tile, onSplit }: Readonly<{ tile: Tile; onSplit: () => void }>) {
  const { t } = useText();
  const go = useGo();
  const { cause } = tile.cards[0];
  return (
    <Menu
      label={t("group.options", { cause: cause.title })}
      className="qbs-icon-btn"
      align="end"
      button={<Ellipsis {...line(17)} />}
    >
      {(close) => (
        <>
          <MenuItem
            icon={<Mail {...line(15)} />}
            onSelect={() => {
              go(`/group?cause=${cause.id}`);
            }}
          >
            {t("group.reply")}
          </MenuItem>
          <MenuItem
            icon={<Tags {...line(15)} />}
            onSelect={() => {
              go(`/causes/${cause.id}`);
            }}
          >
            {t("group.cause")}
          </MenuItem>
          <MenuItem
            icon={<Ungroup {...line(15)} />}
            onSelect={() => {
              close();
              onSplit();
            }}
          >
            {t("group.split")}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

/** Names of the filters and of their values. */
function useFilterNames(cards: readonly Card[]) {
  const { i18n, t } = useText();
  const { facts, origins, staff } = useOptions();
  const causes = new Map(cards.map(({ cause }) => [cause.id, cause.title]));
  const people = new Map([
    ...cards.flatMap(({ assignee }) => (assignee ? [[assignee.id, assignee.name ?? ""]] : [])),
    ...staff.map(({ id, name }) => [id, name]),
  ] as [string, string][]);
  const filterName = (name: string) => {
    if (name === "origin" || name === "assignee" || name === "cause") return t(`filter.${name}`);
    return i18n.text(facts.find(({ key }) => key === name)?.label) || name;
  };
  const valueName = (name: string, value: string) => {
    if (value === NONE) {
      if (name === "assignee") return t("assignee.none");
      return name === "cause" ? t("cause.unclassified") : t("fact.unknown");
    }
    if (name === "assignee") return people.get(value) ?? value;
    if (name === "cause") return causes.get(value) ?? value;
    if (name === "origin") return i18n.text(origins[value]?.label) || value;
    const values = facts.find(({ key }) => key === name)?.values ?? {};
    return i18n.text(values[value]?.label) || value;
  };
  return { filterName, valueName };
}

function FilterMenu({
  query,
  cards,
  onChange,
}: Readonly<{
  query: BoardQuery;
  /** The ones of the process and the scope, before the filters. */
  cards: readonly Card[];
  onChange: (filters: BoardQuery["filters"]) => void;
}>) {
  const { t } = useText();
  const options = useOptions();
  const [current, setCurrent] = useState<string | null>(null);
  const { filterName, valueName } = useFilterNames(cards);
  const count = Object.values(query.filters).flat().length;
  const counts = new Map<string, number>();
  if (current !== null) {
    for (const card of cards) {
      const value = filterValue(card, current);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return (
    <Menu
      label={t("board.filters")}
      named
      className="qbs-tool"
      align="end"
      button={
        <>
          <ListFilter {...line(16)} />
          <span>{t("board.filters")}</span>
          {count > 0 && <b>{count}</b>}
        </>
      }
    >
      {(close) =>
        current === null ? (
          <>
            {filterNames(options).map((name) => (
              <MenuItem
                key={name}
                note={
                  <>
                    {query.filters[name]?.length}
                    <ChevronRight {...line(14)} />
                  </>
                }
                onSelect={() => {
                  setCurrent(name);
                }}
              >
                {filterName(name)}
              </MenuItem>
            ))}
            {count > 0 && (
              <>
                <hr />
                <MenuItem
                  onSelect={() => {
                    close();
                    onChange({});
                  }}
                >
                  {t("board.clearFilters")}
                </MenuItem>
              </>
            )}
          </>
        ) : (
          <>
            <MenuItem
              icon={<ChevronLeft {...line(14)} />}
              onSelect={() => {
                setCurrent(null);
              }}
            >
              <b>{filterName(current)}</b>
            </MenuItem>
            <hr />
            {[...counts]
              .toSorted(([, a], [, b]) => b - a)
              .map(([value, total]) => (
                <MenuItem
                  key={value}
                  many
                  checked={query.filters[current]?.includes(value) ?? false}
                  note={total}
                  onSelect={() => {
                    onChange(toggleFilter(query.filters, current, value));
                  }}
                >
                  {valueName(current, value)}
                </MenuItem>
              ))}
          </>
        )
      }
    </Menu>
  );
}

function CaseList({
  cards,
  now,
  linkTo,
}: Readonly<{ cards: readonly Card[]; now: Date; linkTo: (card: Card) => string }>) {
  const { t } = useText();
  return (
    <div className="qbs-list">
      {statuses.map((status) => {
        const own = cards.filter((card) => card.status === status);
        return (
          own.length > 0 && (
            <section key={status} aria-label={t(`status.${status}`)}>
              <header>
                <StatusIcon status={status} />
                <h2>{t(status === "resolved" ? "status.resolvedToday" : `status.${status}`)}</h2>
                <span className="qbs-num">{own.length}</span>
              </header>
              {own.map((card) => (
                <Go key={card.id} to={linkTo(card)} className="qbs-row">
                  <span className="qbs-row-number qbs-num">{card.number}</span>
                  <strong className="qbs-cut">{personText(card)}</strong>
                  <span className="qbs-row-cause">
                    <span className="qbs-cut">{causeText(t, card)}</span>
                    {flagsOf(card).map((flag) => (
                      <FlagChip
                        key={flag.kind === "fact" ? flag.key : flag.kind}
                        flag={flag}
                        card={card}
                      />
                    ))}
                  </span>
                  <CardPlace card={card} />
                  <DueText card={card} now={now} />
                  <span className="qbs-row-person">
                    {(card.status !== "resolved" || card.assignee) && (
                      <Avatar name={card.assignee ? (card.assignee.name ?? "") : null} />
                    )}
                  </span>
                </Go>
              ))}
            </section>
          )
        );
      })}
    </div>
  );
}

const BONES = [
  [62, 48, 71],
  [54, 66],
  [58, 44, 62],
  [50, 57],
];

function Loading() {
  const { t } = useText();
  return (
    <div className="qbs-lanes" aria-busy="true" aria-label={t("board.loading")}>
      {BONES.map((cards) => (
        <section key={cards.join("-")}>
          <span className="qbs-bone qbs-bone-title" />
          {cards.map((width) => (
            <div key={width} className="qbs-bone-card">
              <span className="qbs-bone" style={{ width: `${String(width)}%` }} />
              <span className="qbs-bone" style={{ width: `${String(width + 26)}%` }} />
              <span className="qbs-bone" style={{ width: `${String(100 - width)}%` }} />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

type Opened =
  { readonly kind: "new" } | { readonly kind: "resolve" | "reopen"; readonly card: Card };

export function BoardPage() {
  const { i18n, t } = useText();
  const { user, processes } = useOptions();
  const go = useGo();
  const now = useNow();
  const query = parseQuery(useRoute().params);
  const [search, setSearch] = useState(query.search);
  const [sort, setSort] = usePreference("sort", sorts);
  const [columnsBy, setColumnsBy] = usePreference("columns", ["step", "status"]);
  const [grouping, setGrouping] = usePreference("group", ["on", "off"]);
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<Opened | null>(null);
  const { data, error, isLoading, mutate } = useBoard();
  const causes = useCauses().data?.causes ?? [];
  const { move } = useCaseOperations();

  const change = (next: Partial<BoardQuery>) => {
    if (next.search !== undefined) setSearch(next.search);
    go(formatQuery({ ...query, search, ...next }), { replace: true });
  };
  const all = data?.incidents ?? [];
  const isOpen = (card: Card) => card.status !== "resolved";
  const inProcess = (id: string) => all.filter((card) => id === ALL || card.process === id);
  const unfiltered = visibleCards(all, { ...query, search: "", filters: {} }, user.id);
  const cards = sortCards(visibleCards(all, { ...query, search }, user.id), sort);
  // The case keeps the filters: it goes to the next one and back to the same board.
  const linkTo = ({ id }: Card) => `/incidents/${id}${formatQuery({ ...query, search })}`;
  const overdue = inProcess(query.process).filter((card) => card.deadline?.overdue).length;
  const isNarrow = hasFilters(query) || search.trim() !== "";
  const process = processes.find(({ id }) => id === query.process);
  const byStep = process?.board === "steps" && columnsBy === "step";
  const { filterName, valueName } = useFilterNames(all);

  const tiles = (
    id: string,
    own: readonly Card[],
    rest: Omit<Column, "id" | "items" | "total" | "hasMore">,
  ): Column => {
    const found = tilesOf(own, { group: grouping === "on", apart });
    return {
      ...rest,
      id,
      items: found.slice(0, PER_COLUMN),
      total: own.length,
      hasMore: found.length > PER_COLUMN,
    };
  };
  const closed = tiles(
    "resolved",
    cards.filter((card) => !isOpen(card)),
    {
      title: t("status.resolvedToday"),
      status: "resolved",
      rule: null,
    },
  );
  const stepColumns = ({ steps }: ProcessInfo) =>
    steps
      .filter(({ hidden }) => !hidden)
      .map(({ id, label, rule }) =>
        tiles(
          `step:${id}`,
          cards.filter((card) => isOpen(card) && card.step === id),
          { title: i18n.text(label), status: "new", rule: rule === null ? "" : i18n.text(rule) },
        ),
      );
  const statusColumns = statuses
    .filter((status) => status !== "resolved")
    .map((status) =>
      tiles(
        status,
        cards.filter((card) => card.status === status),
        {
          title: t(`status.${status}`),
          status,
          rule: null,
        },
      ),
    );
  /** Open cases that are in no column, e.g. the ones opened by hand without a step. */
  const outside = ({ steps }: ProcessInfo) => {
    const shown = new Set(steps.filter(({ hidden }) => !hidden).map(({ id }) => id));
    const own = cards.filter((card) => isOpen(card) && !shown.has(card.step ?? ""));
    const rest = { title: t("column.noStep"), status: "new", rule: "" } as const;
    return own.length > 0 ? [tiles("step:", own, rest)] : [];
  };
  const openColumns = byStep ? [...outside(process), ...stepColumns(process)] : statusColumns;
  const columns =
    query.scope === "resolved"
      ? [closed]
      : [...openColumns, ...(query.scope === "open" ? [closed] : [])];

  const moveTo = (card: Card, status: Status) => {
    if (status === "resolved") setOpened({ kind: "resolve", card });
    else if (card.status === "resolved") setOpened({ kind: "reopen", card });
    else void move(card, status);
  };
  const usualPerDay = (cause: string) => {
    const found = causes.find(({ id }) => id === cause);
    return Math.max(1, Math.round((found?.counts.previous ?? 0) / 30));
  };
  const tileName = ({ cards: [card, ...others], isGroup }: Tile) =>
    isGroup
      ? t("group.name", { cause: card.cause.title, count: others.length + 1 })
      : `${personText(card)}. ${causeText(t, card)}`;

  return (
    <>
      <header className="qbs-head">
        <div className="qbs-title-row">
          <h1>{t("board.title")}</h1>
          <Menu
            label={t("board.scope")}
            className="qbs-scope"
            button={
              <>
                {t(`scope.${query.scope}`)}
                <ChevronDown {...line(14)} />
              </>
            }
          >
            {(close) =>
              scopes.map((scope) => (
                <MenuItem
                  key={scope}
                  checked={scope === query.scope}
                  onSelect={() => {
                    close();
                    change({ scope });
                  }}
                >
                  {t(`scope.${scope}`)}
                </MenuItem>
              ))
            }
          </Menu>
          {overdue > 0 && query.scope !== "overdue" && (
            <button
              type="button"
              className="qbs-overdue"
              onClick={() => {
                change({ scope: "overdue" });
              }}
            >
              <ClockAlert {...line(15)} />
              {t("board.overdue", { count: overdue })}
            </button>
          )}
          <Go to="/causes" className={classes(buttonLook("secondary"), "qbs-end")}>
            <Tags {...line(15)} />
            <span>{t("causes.title")}</span>
          </Go>
          <ActionButton
            look="primary"
            icon={Plus}
            onClick={() => {
              setOpened({ kind: "new" });
            }}
          >
            {t("board.new")}
          </ActionButton>
        </div>
        <div className="qbs-tab-row">
          <div className="qbs-tabs" role="group" aria-label={t("board.process")}>
            {[{ id: ALL, label: t("board.all") }, ...processes].map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === query.process}
                onClick={() => {
                  change({ process: id });
                }}
              >
                {i18n.text(label)}
                {data && <span className="qbs-num">{inProcess(id).filter(isOpen).length}</span>}
              </button>
            ))}
          </div>
          <div className="qbs-tools">
            <label className="qbs-search">
              <Search {...line(15)} />
              <input
                type="search"
                value={search}
                placeholder={t("action.search")}
                aria-label={t("board.searchHint")}
                onChange={(event) => {
                  change({ search: event.currentTarget.value });
                }}
              />
            </label>
            <FilterMenu
              query={query}
              cards={unfiltered}
              onChange={(filters) => {
                change({ filters });
              }}
            />
            <Menu
              label={t("board.view")}
              named
              className="qbs-tool"
              align="end"
              button={
                <>
                  <Settings2 {...line(16)} />
                  <span>{t("board.view")}</span>
                </>
              }
            >
              {() => (
                <>
                  {process?.board === "steps" && query.view === "board" && (
                    <>
                      <h3>{t("board.columns")}</h3>
                      {(["step", "status"] as const).map((kind) => (
                        <MenuItem
                          key={kind}
                          checked={kind === columnsBy}
                          onSelect={() => {
                            setColumnsBy(kind);
                          }}
                        >
                          {t(`board.by.${kind}`)}
                        </MenuItem>
                      ))}
                      <hr />
                    </>
                  )}
                  <h3>{t("board.sort")}</h3>
                  {sorts.map((kind) => (
                    <MenuItem
                      key={kind}
                      checked={kind === sort}
                      onSelect={() => {
                        setSort(kind);
                      }}
                    >
                      {t(`sort.${kind}`)}
                    </MenuItem>
                  ))}
                  {query.view === "board" && (
                    <>
                      <hr />
                      <MenuSwitch
                        checked={grouping === "on"}
                        onChange={(isOn) => {
                          setApart(new Set());
                          setGrouping(isOn ? "on" : "off");
                        }}
                      >
                        {t("board.group")}
                      </MenuSwitch>
                    </>
                  )}
                </>
              )}
            </Menu>
            <div className="qbs-pair" role="group" aria-label={t("board.shape")}>
              {(["board", "list"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={view === query.view}
                  aria-label={t(`board.as.${view}`)}
                  title={t(`board.as.${view}`)}
                  onClick={() => {
                    change({ view });
                  }}
                >
                  {view === "board" ? <Columns3 {...line(15)} /> : <List {...line(16)} />}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>
      {hasFilters(query) && (
        <div className="qbs-applied">
          {Object.entries(query.filters).flatMap(([name, values]) =>
            values.map((value) => (
              <button
                key={`${name}:${value}`}
                type="button"
                aria-label={t("board.removeFilter", { value: valueName(name, value) })}
                onClick={() => {
                  change({ filters: toggleFilter(query.filters, name, value) });
                }}
              >
                <i>{filterName(name)}:</i>
                {valueName(name, value)}
                <X {...line(13)} />
              </button>
            )),
          )}
          <button
            type="button"
            className="qbs-link"
            onClick={() => {
              change({ filters: {} });
            }}
          >
            {t("action.clear")}
          </button>
        </div>
      )}
      {isLoading && <Loading />}
      {error && !data && (
        <Empty icon={CloudOff} title={t("board.failed")} text={t("board.failedHint")}>
          <ActionButton onClick={() => void mutate()}>{t("action.retry")}</ActionButton>
        </Empty>
      )}
      {data && cards.length === 0 && (isNarrow || query.scope !== "open") && (
        <Empty
          icon={Search}
          title={t(
            !isNarrow && query.scope === "overdue" ? "board.noneOverdue" : "board.noResults",
          )}
          text={t(isNarrow ? "board.noResultsHint" : `scope.empty.${query.scope}`)}
        >
          <ActionButton
            onClick={() => {
              change({ filters: {}, search: "", scope: isNarrow ? query.scope : "open" });
            }}
          >
            {t(isNarrow ? "board.clearAll" : "board.seeOpen")}
          </ActionButton>
        </Empty>
      )}
      {data && cards.length === 0 && !isNarrow && query.scope === "open" && (
        <Empty icon={CircleCheck} title={t("board.empty")} text={t("board.emptyHint")}>
          <Go to="/causes" className={buttonLook("secondary")}>
            {t("board.watched")}
          </Go>
        </Empty>
      )}
      {cards.length > 0 && query.view === "list" && (
        <CaseList cards={cards} now={now} linkTo={linkTo} />
      )}
      {cards.length > 0 && query.view === "board" && (
        <Kanban<Tile>
          label={t("board.title")}
          columns={columns.map(({ id, title, items, total: count }) => ({
            id,
            title,
            items: [...items],
            total: count,
          }))}
          getItemId={({ id }) => id}
          getItemLabel={tileName}
          canMove={({ item }) => !item.isGroup && !byStep}
          onMove={({ item, to }) => {
            const status = statuses.find((candidate) => candidate === to);
            if (status) moveTo(item.cards[0], status);
          }}
          onOpen={({ cards: [card], isGroup }) => {
            go(isGroup ? `/group?cause=${card.cause.id}` : linkTo(card));
          }}
          renderColumnIcon={({ id }) => {
            const column = columns.find((candidate) => candidate.id === id);
            return column?.rule === null ? <StatusIcon status={column.status} size={17} /> : null;
          }}
          renderColumnAction={({ id }) => {
            const rule = columns.find((candidate) => candidate.id === id)?.rule;
            return rule ? <p>{rule}</p> : null;
          }}
          renderColumnFooter={({ id, total: count = 0 }) =>
            columns.find((candidate) => candidate.id === id)?.hasMore && (
              <button
                type="button"
                className="qbs-see-more"
                onClick={() => {
                  change({ view: "list" });
                }}
              >
                {t("board.seeList", { count })}
              </button>
            )
          }
          empty={({ id }) => {
            if (id === "resolved") return t("column.noneResolved");
            return t(byStep ? "column.noneStep" : "column.none");
          }}
          renderCard={(tile) =>
            tile.isGroup ? (
              <GroupTile tile={tile} now={now} usual={usualPerDay(tile.cards[0].cause.id)} />
            ) : (
              <SingleTile card={tile.cards[0]} now={now} showStatus={byStep} />
            )
          }
          renderCardAction={(tile) =>
            tile.isGroup ? (
              <GroupMenu
                tile={tile}
                onSplit={() => {
                  setApart(new Set([...apart, tile.cards[0].cause.id]));
                }}
              />
            ) : (
              <CaseMenu card={tile.cards[0]} onMove={moveTo} />
            )
          }
        />
      )}
      {opened?.kind === "new" && (
        <NewIncidentDialog
          process={query.process === ALL ? null : query.process}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
      {opened?.kind === "resolve" && (
        <ResolveDialog
          card={opened.card}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
      {opened?.kind === "reopen" && (
        <ReopenDialog
          card={opened.card}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
    </>
  );
}
