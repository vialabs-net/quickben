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
  formatQuery,
  hasFilters,
  isOpen,
  NONE,
  parseQuery,
  risingOf,
  scopes,
  sortCards,
  sorts,
  tilesOf,
  toggleFilter,
  visibleCards,
} from "./board";
import { AssigneeItems, StatusItems } from "./case-menus";
import { Go, useGo, useNow, useOptions, usePreference, useRoute, useText } from "./context";
import { NewIncidentDialog, ReopenDialog, ResolveDialog } from "./dialogs";
import { channelName, firstName, personName, tallyOf } from "./format";
import { line, PlaceIcon, StatusIcon } from "./icons";
import { Menu, MenuItem, MenuOptions, MenuSwitch } from "./menu";
import { useCaseOperations } from "./operations";
import {
  ActionButton,
  Avatar,
  buttonLook,
  CardPlace,
  classes,
  DueText,
  Empty,
  Pair,
  ProcessTabs,
  SearchBox,
} from "./parts";

import type { Status } from "../records";
import type { Card, CauseInfo, ProcessInfo } from "../schemas";
import type { BoardQuery, Tile } from "./board";
import type { SupportText } from "./context";
import type { KanbanColumn } from "@quickben/admin/kanban";

/** Most tiles of a column. The rest are in the list. */
const PER_COLUMN = 20;

interface Column extends KanbanColumn<Tile> {
  hasMore: boolean;
}

interface Flag {
  readonly text: string;
  readonly tone?: string;
  readonly hint?: string;
}

/** What changes the priority of a case. At most two. */
export function Flags({ card }: Readonly<{ card: Card }>) {
  const { i18n, t } = useText();
  const { channels } = useOptions();
  const undelivered = channels.find(({ id }) => id === card.undelivered);
  const isHandedOff = card.level > 1 && card.resolver !== "support";
  const name = card.resolverName ?? t(`resolver.${card.resolver}`);
  const open: (Flag | false | undefined)[] = [
    undelivered && {
      text: t("flag.undelivered", { channel: channelName(i18n, undelivered) }),
      tone: "bad",
    },
    isHandedOff && {
      text: t("flag.handedOff", { name }),
      hint: t("flag.handedOffHint", { name }),
    },
    card.cause.unclassified && {
      text: t("cause.unclassified"),
      tone: "hollow",
      hint: t("flag.unclassifiedHint"),
    },
    ...card.warnings.map(({ label, hint }) => ({ text: i18n.text(label), hint: i18n.text(hint) })),
  ];
  const flags = isOpen(card) ? open : [card.closedAlone && { text: t("flag.alone") }];
  return flags
    .filter((flag) => !!flag)
    .slice(0, 2)
    .map(({ text, tone, hint }) => (
      <span key={text} className="qbs-chip" data-tone={tone} title={hint}>
        {tone === "bad" && <MailX {...line(13)} />}
        {text}
      </span>
    ));
}

/** What the person said, until someone knows the cause. */
export const causeText = (
  t: SupportText,
  { cause, summary }: Pick<Card, "cause" | "summary">,
): string => (cause.unclassified && summary ? t("text.quote", { text: summary }) : cause.title);

const Assignee = ({ card }: Readonly<{ card: Card }>) =>
  (isOpen(card) || card.assignee) && (
    <Avatar name={card.assignee ? (card.assignee.name ?? "") : null} />
  );

function SingleTile({
  card,
  now,
  showStatus,
}: Readonly<{ card: Card; now: Date; showStatus: boolean }>) {
  const { t } = useText();
  return (
    <>
      <span className="qbs-tile-top">
        <strong>{personName(card)}</strong>
        <DueText card={card} now={now} />
      </span>
      <span className="qbs-tile-cause">{causeText(t, card)}</span>
      <span className="qbs-tile-flags">
        <Flags card={card} />
      </span>
      <span className="qbs-tile-foot">
        <CardPlace card={card} />
        <span className="qbs-tile-people">
          {showStatus && isOpen(card) && (
            <span role="img" aria-label={t(`status.${card.status}`)}>
              <StatusIcon status={card.status} size={15} />
            </span>
          )}
          <Assignee card={card} />
        </span>
      </span>
    </>
  );
}

export function RisingChip({ cause }: Readonly<{ cause: CauseInfo }>) {
  const { t } = useText();
  const rising = risingOf(cause);
  return (
    rising && (
      <span className="qbs-chip" data-tone="now" title={t("flag.risingHint", rising)}>
        <TrendingUp {...line(13)} />
        {t("flag.rising")}
      </span>
    )
  );
}

const NAMES = 3;

function GroupTile({
  cards,
  now,
  cause,
}: Readonly<{ cards: Tile["cards"]; now: Date; cause: CauseInfo | undefined }>) {
  const { i18n, t } = useText();
  const names = cards.slice(0, NAMES).map((card) => firstName(card.name) || personName(card));
  const more = cards.length - names.length;
  return (
    <>
      <span className="qbs-tile-top qbs-stack">
        <strong>{cards[0].cause.title}</strong>
        <DueText card={cards[0]} now={now} />
      </span>
      <span className="qbs-tile-cause">
        <b>{t("group.people", { count: cards.length })}:</b>{" "}
        {i18n.list([...names, ...(more > 0 ? [t("group.more", { count: more })] : [])])}
      </span>
      <span className="qbs-tile-flags">{cause && <RisingChip cause={cause} />}</span>
      <span className="qbs-tile-foot">
        <span className="qbs-from">
          {tallyOf(i18n, useOptions(), cards)
            .slice(0, 2)
            .map(({ value, icon, count }) => (
              <span key={value} className="qbs-tally">
                {icon && <PlaceIcon name={icon} />}
                {value} <b>{count}</b>
              </span>
            ))}
        </span>
      </span>
    </>
  );
}

const optionsButton = { className: "qbs-icon-btn", button: <Ellipsis {...line(17)} /> } as const;

function CaseMenu({
  card,
  onMove,
}: Readonly<{ card: Card; onMove: (card: Card, status: Status) => void }>) {
  const { t } = useText();
  return (
    <Menu {...optionsButton} label={t("case.options", { person: personName(card) })} align="end">
      <h3>{t("case.moveTo")}</h3>
      <StatusItems
        card={card}
        onMove={(status) => {
          onMove(card, status);
        }}
      />
      {isOpen(card) && (
        <>
          <hr />
          <h3>{t("case.assignee")}</h3>
          <AssigneeItems card={card} />
        </>
      )}
    </Menu>
  );
}

function GroupMenu({
  tile,
  to,
  onSplit,
}: Readonly<{ tile: Tile; to: string; onSplit: () => void }>) {
  const { t } = useText();
  const go = useGo();
  const { cause } = tile.cards[0];
  const goTo = (address: string) => () => {
    go(address);
  };
  const options = [
    { icon: Mail, text: t("group.reply"), select: goTo(to) },
    { icon: Tags, text: t("group.cause"), select: goTo(`/causes/${cause.id}`) },
    { icon: Ungroup, text: t("group.split"), select: onSplit },
  ];
  return (
    <Menu {...optionsButton} label={t("group.options", { cause: cause.title })} align="end">
      {options.map(({ icon: Icon, text, select }) => (
        <MenuItem key={text} icon={<Icon {...line(15)} />} onSelect={select}>
          {text}
        </MenuItem>
      ))}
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

interface FilterProps {
  readonly query: BoardQuery;
  /** The ones of the process and the scope, before the filters. */
  readonly cards: readonly Card[];
  readonly onChange: (filters: BoardQuery["filters"]) => void;
}

/** The filters, and the values of the one that is open. */
function FilterOptions({ query, cards, onChange }: FilterProps) {
  const { t } = useText();
  const options = useOptions();
  const [current, setCurrent] = useState<string | null>(null);
  const { filterName, valueName } = useFilterNames(cards);
  if (current === null) {
    return (
      <>
        {filterNames(options).map((name) => (
          <MenuItem
            key={name}
            stays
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
        {hasFilters(query) && (
          <>
            <hr />
            <MenuItem
              onSelect={() => {
                onChange({});
              }}
            >
              {t("board.clearFilters")}
            </MenuItem>
          </>
        )}
      </>
    );
  }
  const counts = new Map<string, number>();
  for (const card of cards) {
    const value = filterValue(card, current);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return (
    <>
      <MenuItem
        icon={<ChevronLeft {...line(14)} />}
        stays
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
  );
}

function FilterMenu(props: FilterProps) {
  const { t } = useText();
  const count = Object.values(props.query.filters).flat().length;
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
      <FilterOptions {...props} />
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
        if (own.length === 0) return null;
        const name = t(status === "resolved" ? "status.resolvedToday" : `status.${status}`);
        return (
          <section key={status} aria-label={name}>
            <header>
              <StatusIcon status={status} />
              <h2>{name}</h2>
              <span className="qbs-num">{own.length}</span>
            </header>
            {own.map((card) => (
              <Go key={card.id} to={linkTo(card)} className="qbs-row">
                <span className="qbs-row-number qbs-num">{card.number}</span>
                <strong className="qbs-cut">{personName(card)}</strong>
                <span className="qbs-row-cause">
                  <span className="qbs-cut">{causeText(t, card)}</span>
                  <Flags card={card} />
                </span>
                <CardPlace card={card} />
                <DueText card={card} now={now} />
                <span className="qbs-row-person">
                  <Assignee card={card} />
                </span>
              </Go>
            ))}
          </section>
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

function LoadingBoard() {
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

type Opened = "new" | { readonly card: Card; readonly to: "resolve" | "reopen" };

export function BoardPage() {
  const { i18n, t } = useText();
  const { user, processes, detector } = useOptions();
  const go = useGo();
  const now = useNow();
  const query = parseQuery(useRoute().params);
  const [search, setSearch] = useState(query.search);
  const [sort, setSort] = usePreference("sort", sorts);
  const [columnsBy, setColumnsBy] = usePreference("columns", ["step", "status"]);
  const [grouping, setGrouping] = usePreference("group", ["on", "off"]);
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<Opened | null>(null);
  // On a phone, the tabs and the search leave their place to the cases while they are read.
  const [isFolded, setFolded] = useState(false);
  const { data, error, isLoading, mutate } = useBoard();
  const causes = useCauses().data?.causes ?? [];
  const { move } = useCaseOperations();

  const typed = { ...query, search };
  const change = (next: Partial<BoardQuery>) => {
    if (next.search !== undefined) setSearch(next.search);
    go(formatQuery({ ...typed, ...next }), { replace: true });
  };
  const close = () => {
    setOpened(null);
  };
  const all = data?.incidents ?? [];
  const cards = sortCards(visibleCards(all, typed, user.id), sort);
  // The case keeps the filters: it goes to the next one and back to the same board.
  const linkTo = ({ id }: Card) => `/incidents/${id}${formatQuery(typed)}`;
  const groupLink = ([{ cause, status }]: Tile["cards"]) =>
    `/group?cause=${cause.id}&status=${status}`;
  const inProcess = (process: string) =>
    visibleCards(all, { ...typed, process }, user.id).filter(
      (card) => isOpen(card) || query.scope === "resolved",
    ).length;
  const overdue = visibleCards(
    all,
    { ...query, search: "", filters: {}, scope: "overdue" },
    user.id,
  ).length;
  const process = processes.find(({ id }) => id === query.process);
  const byStep = process?.board === "steps" && columnsBy === "step";
  const isSystem = (card: Card) =>
    processes.some(({ id, system }) => id === card.process && system);
  const { filterName, valueName } = useFilterNames(all);

  const column = (id: string, title: string, own: readonly Card[], description = ""): Column => {
    const tiles = tilesOf(own, {
      group: (card) => grouping === "on" && !isSystem(card),
      apart,
    });
    return {
      id,
      title,
      description,
      items: tiles.slice(0, PER_COLUMN),
      total: own.length,
      hasMore: tiles.length > PER_COLUMN,
    };
  };
  const statusColumn = (status: Status) =>
    column(
      status,
      t(status === "resolved" ? "status.resolvedToday" : `status.${status}`),
      cards.filter((card) => card.status === status),
    );
  const stepColumns = ({ steps }: ProcessInfo) => {
    const shown = steps.filter(({ hidden }) => !hidden);
    const inStep = (step: string | null) =>
      cards.filter((card) => isOpen(card) && card.step === step);
    // Open cases in no column, e.g. the ones opened by hand without a step.
    const outside = cards.filter(
      (card) => isOpen(card) && !shown.some(({ id }) => id === card.step),
    );
    return [
      ...(outside.length > 0 ? [column("step:", t("column.noStep"), outside)] : []),
      ...shown.map(({ id, label, rule }) =>
        column(`step:${id}`, i18n.text(label), inStep(id), i18n.text(rule)),
      ),
    ];
  };
  const openColumns = byStep
    ? stepColumns(process)
    : (["new", "in_progress", "waiting"] as const).map(statusColumn);
  const columns = [
    ...(query.scope === "resolved" ? [] : openColumns),
    ...(query.scope === "open" || query.scope === "resolved" ? [statusColumn("resolved")] : []),
  ];

  const moveTo = (card: Card, status: Status) => {
    if (status === "resolved") setOpened({ card, to: "resolve" });
    else if (isOpen(card)) void move(card, status);
    else setOpened({ card, to: "reopen" });
  };
  const nothing = () => {
    if (search.trim() !== "" || hasFilters(query)) {
      return {
        icon: Search,
        title: t("board.noResults"),
        text: search.trim()
          ? t("board.noMatch", { search: search.trim() })
          : t("board.noMatchFilters"),
        action: t("board.clearAll"),
        next: { filters: {}, search: "" },
      };
    }
    return {
      icon: query.scope === "open" ? CircleCheck : Search,
      title: t(`scope.none.${query.scope}`),
      text: t(`scope.empty.${query.scope}`, { detector: i18n.text(detector) }),
      action: t("board.seeOpen"),
      next: { scope: "open" as const },
    };
  };
  const none = nothing();

  return (
    <>
      <header className="qbs-head" data-folded={isFolded}>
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
            {scopes.map((scope) => (
              <MenuItem
                key={scope}
                checked={scope === query.scope}
                onSelect={() => {
                  change({ scope });
                }}
              >
                {t(`scope.${scope}`)}
              </MenuItem>
            ))}
          </Menu>
          {overdue > 0 && query.scope !== "overdue" && (
            <button
              type="button"
              className="qbs-overdue"
              aria-label={t("board.overdue", { count: overdue })}
              onClick={() => {
                change({ scope: "overdue", search: "", filters: {} });
              }}
            >
              <ClockAlert {...line(15)} />
              <span className="qbs-long">{t("board.overdue", { count: overdue })}</span>
              <span className="qbs-short">{overdue}</span>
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
              setOpened("new");
            }}
          >
            {t("new.title")}
          </ActionButton>
        </div>
        <div className="qbs-tab-row">
          <ProcessTabs
            all={t("board.all")}
            value={query.process}
            count={data ? inProcess : null}
            onChange={(id) => {
              change({ process: id });
            }}
          />
          <div className="qbs-tools">
            <SearchBox
              value={search}
              label={t("board.searchHint")}
              placeholder={t("action.search")}
              onChange={(value) => {
                change({ search: value });
              }}
            />
            <FilterMenu
              query={query}
              cards={visibleCards(all, { ...query, search: "", filters: {} }, user.id)}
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
              {process?.board === "steps" && query.view === "board" && (
                <>
                  <MenuOptions
                    title={t("board.columns")}
                    options={["step", "status"]}
                    value={columnsBy}
                    stays
                    nameOf={(kind) => t(`board.by.${kind}`)}
                    onChange={setColumnsBy}
                  />
                  <hr />
                </>
              )}
              <MenuOptions
                title={t("board.sort")}
                options={sorts}
                value={sort}
                stays
                nameOf={(kind) => t(`sort.${kind}`)}
                onChange={setSort}
              />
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
            </Menu>
            <Pair
              label={t("board.shape")}
              options={[
                { id: "board", name: t("board.as.board"), icon: Columns3 },
                { id: "list", name: t("board.as.list"), icon: List },
              ]}
              value={query.view}
              onChange={(view) => {
                change({ view });
              }}
            />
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
            {t("board.clearFilters")}
          </button>
        </div>
      )}
      <div
        className="qbs-body"
        onScrollCapture={({ target }) => {
          if (target instanceof Element) setFolded(target.scrollTop > (isFolded ? 8 : 56));
        }}
      >
        {isLoading && <LoadingBoard />}
        {error && !data && (
          <Empty icon={CloudOff} title={t("board.failed")} text={t("board.failedHint")}>
            <ActionButton onClick={() => void mutate()}>{t("action.retry")}</ActionButton>
          </Empty>
        )}
        {data && cards.length === 0 && (
          <Empty icon={none.icon} title={none.title} text={none.text}>
            {none.icon === CircleCheck ? (
              <Go to="/causes" className={buttonLook("secondary")}>
                {t("board.watched")}
              </Go>
            ) : (
              <ActionButton
                onClick={() => {
                  change(none.next);
                }}
              >
                {none.action}
              </ActionButton>
            )}
          </Empty>
        )}
        {cards.length > 0 && query.view === "list" && (
          <CaseList cards={cards} now={now} linkTo={linkTo} />
        )}
        {cards.length > 0 && query.view === "board" && (
          <Kanban<Tile>
            label={t("board.title")}
            columns={columns}
            getItemId={({ id }) => id}
            getItemLabel={({ cards: [card, ...others], isGroup }) =>
              isGroup
                ? t("group.name", { cause: card.cause.title, count: others.length + 1 })
                : `${personName(card)}. ${causeText(t, card)}`
            }
            canMove={({ item }) => !item.isGroup && !byStep}
            onMove={({ item, to }) => {
              const status = statuses.find((candidate) => candidate === to);
              if (status) moveTo(item.cards[0], status);
            }}
            onOpen={({ cards: tile, isGroup }) => {
              go(isGroup ? groupLink(tile) : linkTo(tile[0]));
            }}
            renderColumnIcon={({ id }) => {
              const status = statuses.find((candidate) => candidate === id);
              return status && <StatusIcon status={status} size={17} />;
            }}
            renderColumnFooter={({ id, total: count = 0 }) =>
              columns.some((candidate) => candidate.id === id && candidate.hasMore) && (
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
            renderCard={({ cards: tile, isGroup }) =>
              isGroup ? (
                <GroupTile
                  cards={tile}
                  now={now}
                  cause={causes.find(({ id }) => id === tile[0].cause.id)}
                />
              ) : (
                <SingleTile card={tile[0]} now={now} showStatus={byStep} />
              )
            }
            renderCardAction={(tile) =>
              tile.isGroup ? (
                <GroupMenu
                  tile={tile}
                  to={groupLink(tile.cards)}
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
      </div>
      {opened === "new" && (
        <NewIncidentDialog process={query.process === ALL ? null : query.process} onClose={close} />
      )}
      {typeof opened === "object" && opened?.to === "resolve" && (
        <ResolveDialog card={opened.card} onClose={close} />
      )}
      {typeof opened === "object" && opened?.to === "reopen" && (
        <ReopenDialog card={opened.card} onClose={close} />
      )}
    </>
  );
}
