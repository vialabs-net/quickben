"use client";

import {
  ArrowDown,
  ArrowLeft,
  CircleHelp,
  CloudOff,
  Merge,
  Plus,
  Search,
  Tags,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";

import { useBoard, useCauses } from "./api";
import { ALL } from "./board";
import { Go, useGo, useOptions, useText } from "./context";
import { CauseDialog, MergeDialog } from "./dialogs";
import { placesOf, typical } from "./format";
import { line, PlaceIcon } from "./icons";
import { ActionButton, Empty } from "./parts";
import { plainText, similarTo } from "./search";

import type { CauseInfo } from "../schemas";

type Order = "open" | "recent" | "time";
const compare: Readonly<Record<Order, (a: CauseInfo, b: CauseInfo) => number>> = {
  open: (a, b) => b.counts.open - a.counts.open || b.counts.recent - a.counts.recent,
  recent: (a, b) => b.counts.recent - a.counts.recent,
  time: (a, b) => (b.counts.medianMinutes ?? 0) - (a.counts.medianMinutes ?? 0),
};

/** Whether a cause happens at least half as much again as the 30 days before. */
const RISING_FROM = 5;
export const isRising = ({ counts }: Pick<CauseInfo, "counts">): boolean =>
  counts.recent >= RISING_FROM && counts.recent > counts.previous * 1.5;

/** Days of the small chart of a row. */
const DAYS = 10;

/** The cases of the last days in ten bars, three days each. */
function Bars({ days }: Readonly<{ days: CauseInfo["days"] }>) {
  const size = Math.ceil(days.length / DAYS);
  const sums = Array.from({ length: DAYS }, (_, index) =>
    days.slice(index * size, (index + 1) * size).reduce((sum, { count }) => sum + count, 0),
  );
  const max = Math.max(1, ...sums);
  return (
    <span className="qbs-bars" aria-hidden="true">
      {sums.map((sum, index) => (
        <i
          key={days[index * size]?.date ?? index}
          data-now={index === DAYS - 1}
          style={{ height: `${String(Math.max(6, (sum / max) * 100))}%` }}
        />
      ))}
    </span>
  );
}

function CauseRow({
  cause,
  similar,
  onMerge,
}: Readonly<{ cause: CauseInfo; similar?: CauseInfo; onMerge: () => void }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const { counts, title, code, days, replies } = cause;
  const [place] = placesOf(i18n, options, cause.places);
  return (
    <tr>
      <th scope="row">
        <span className="qbs-cell">
          <Go to={`/causes/${cause.id}`} className="qbs-cut qbs-row-link" title={code}>
            {title}
          </Go>
          {isRising(cause) && (
            <span
              className="qbs-chip"
              data-tone="now"
              title={t("causes.risingHint", { recent: counts.recent, previous: counts.previous })}
            >
              <TrendingUp {...line(13)} />
              {t("causes.rising")}
            </span>
          )}
          {similar && (
            <button
              type="button"
              className="qbs-chip"
              data-tone="hollow"
              title={t("causes.similar", { title: similar.title })}
              onClick={onMerge}
            >
              <Merge {...line(12)} />
              {t("merge.open")}
            </button>
          )}
        </span>
      </th>
      <td className="qbs-right qbs-num" data-zero={counts.open === 0}>
        {i18n.number(counts.open)}
      </td>
      <td>
        <span className="qbs-month">
          <Bars days={days} />
          <b className="qbs-num">{i18n.number(counts.recent)}</b>
          <i className="qbs-num">{t("causes.before", { count: counts.previous })}</i>
        </span>
      </td>
      <td>
        {place && (
          <span className="qbs-from" title={[place.name, place.detail].filter(Boolean).join(", ")}>
            {place.icon && <PlaceIcon name={place.icon} />}
            <span>{[place.name, place.detail].filter(Boolean).join(", ")}</span>
          </span>
        )}
      </td>
      <td className="qbs-num">
        {counts.medianMinutes === null ? "" : typical(i18n, counts.medianMinutes)}
      </td>
      <td>
        {replies[0] ? (
          <span className="qbs-cut qbs-block">{replies[0].name}</span>
        ) : (
          <span className="qbs-soft">{t("causes.noReply")}</span>
        )}
      </td>
    </tr>
  );
}

type Opened = { readonly create: string } | { readonly merge: CauseInfo };

/** The catalog: why people get stuck, how often, and what to answer. */
export function CausesPage() {
  const { i18n, t } = useText();
  const { processes } = useOptions();
  const go = useGo();
  const { data, error, mutate } = useCauses();
  const { data: board } = useBoard();
  const [process, setProcess] = useState(ALL);
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState<Order>("open");
  const [opened, setOpened] = useState<Opened | null>(null);
  const all = data?.causes ?? [];
  const named = all.filter(({ unclassified }) => !unclassified);
  const inProcess = (cause: CauseInfo) => process === ALL || cause.process === process;
  const words = plainText(search);
  const rows = named
    .filter(
      (cause) =>
        inProcess(cause) &&
        plainText(
          [cause.title, cause.code, cause.explanation, cause.knownSolution].join(" "),
        ).includes(words),
    )
    .toSorted(compare[order]);
  const free = all
    .filter((cause) => cause.unclassified && inProcess(cause))
    .reduce((sum, { counts }) => sum + counts.open, 0);
  const stories = new Set(
    (board?.incidents ?? [])
      .filter(({ cause, status }) => cause.unclassified && status !== "resolved")
      .filter(({ process: own }) => process === ALL || own === process)
      .flatMap(({ summary }) => (summary ? [t("text.quote", { text: summary })] : [])),
  );
  const similarOf = (cause: CauseInfo) =>
    similarTo(
      cause.title,
      named.filter(({ id, process: own }) => id !== cause.id && own === cause.process),
    );
  const close = () => {
    setOpened(null);
  };
  const head = (id: Order, isRight = false) => (
    <th
      scope="col"
      className={isRight ? "qbs-right" : undefined}
      aria-sort={id === order ? "descending" : undefined}
    >
      <button
        type="button"
        onClick={() => {
          setOrder(id);
        }}
      >
        {isRight && id === order && <ArrowDown {...line(12)} />}
        {t(`causes.by.${id}`)}
        {!isRight && id === order && <ArrowDown {...line(12)} />}
      </button>
    </th>
  );

  return (
    <>
      <header className="qbs-head">
        <div className="qbs-crumbs">
          <Go to="" className="qbs-icon-btn" aria-label={t("board.back")}>
            <ArrowLeft {...line(17)} />
          </Go>
          <Go to="" className="qbs-crumb-link">
            {t("board.title")}
          </Go>
        </div>
        <div className="qbs-title-row">
          <h1 className="qbs-alone">{t("causes.title")}</h1>
          <span className="qbs-end" />
          <ActionButton
            look="primary"
            icon={Plus}
            onClick={() => {
              setOpened({ create: "" });
            }}
          >
            {t("cause.create")}
          </ActionButton>
        </div>
        <div className="qbs-tab-row">
          <div className="qbs-tabs" role="group" aria-label={t("board.process")}>
            {[{ id: ALL, label: t("causes.all") }, ...processes].map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === process}
                onClick={() => {
                  setProcess(id);
                }}
              >
                {i18n.text(label)}
                <span className="qbs-num">
                  {named.filter((cause) => id === ALL || cause.process === id).length}
                </span>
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
                aria-label={t("causes.searchHint")}
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                }}
              />
            </label>
          </div>
        </div>
      </header>
      <div className="qbs-table-area">
        {free > 0 && (
          <div className="qbs-free">
            <CircleHelp {...line(17)} />
            <b>{t("causes.free", { count: free })}</b>
            <span className="qbs-cut">{[...stories].join(" ")}</span>
            <span className="qbs-end" />
            <ActionButton
              small
              onClick={() => {
                go("/unclassified");
              }}
            >
              {t("causes.classify")}
            </ActionButton>
          </div>
        )}
        {error && !data && (
          <Empty icon={CloudOff} title={t("causes.failed")} text={t("causes.failedHint")}>
            <ActionButton onClick={() => void mutate()}>{t("action.retry")}</ActionButton>
          </Empty>
        )}
        {!data && !error && (
          <div className="qbs-loading" aria-busy="true" aria-label={t("causes.loading")} />
        )}
        {rows.length > 0 && (
          <table className="qbs-table">
            <thead>
              <tr>
                <th scope="col">{t("case.cause")}</th>
                {head("open", true)}
                {head("recent")}
                <th scope="col">{t("causes.where")}</th>
                {head("time")}
                <th scope="col">{t("causes.reply")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((cause) => {
                const similar = similarOf(cause);
                return (
                  <CauseRow
                    key={cause.id}
                    cause={cause}
                    {...(similar ? { similar } : {})}
                    onMerge={() => {
                      setOpened({ merge: cause });
                    }}
                  />
                );
              })}
            </tbody>
          </table>
        )}
        {data && rows.length === 0 && (
          <Empty
            icon={words ? Search : Tags}
            title={t(words ? "board.noResults" : "causes.none")}
            text={words ? t("causes.noMatch", { search: search.trim() }) : t("causes.noneHint")}
          >
            <ActionButton
              onClick={() => {
                setOpened({ create: search.trim() });
              }}
            >
              {t(words ? "causes.createThis" : "cause.create")}
            </ActionButton>
          </Empty>
        )}
      </div>
      {opened && "create" in opened && (
        <CauseDialog
          title={opened.create}
          {...(process === ALL ? {} : { process })}
          onClose={close}
          onSaved={(id) => {
            go(`/causes/${id}`);
          }}
        />
      )}
      {opened && "merge" in opened && (
        <MergeDialog
          cause={opened.merge}
          onClose={close}
          onMerged={(id) => {
            go(`/causes/${id}`);
          }}
        />
      )}
    </>
  );
}
