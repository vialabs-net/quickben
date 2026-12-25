"use client";

import { ChevronRight, CloudOff, Mail, Merge, Pencil } from "lucide-react";
import { useState } from "react";

import { useBoard, useCause } from "./api";
import { isOpen, sortCards } from "./board";
import { Go, useGo, useNow, useOptions, useText } from "./context";
import { CauseDialog, MergeDialog } from "./dialogs";
import { capital, personName, placesOf, term, typical } from "./format";
import { line, PlaceIcon, StatusIcon } from "./icons";
import { ActionButton, buttonLook, Crumbs, DueText, Empty, Loading } from "./parts";

import type { CauseDetail } from "../schemas";

const share = (part: number, total: number) => ({
  width: `${String(total === 0 ? 0 : Math.round((part / total) * 100))}%`,
});

/** Cases of each day. The number shows when it is pointed at. */
function DayChart({ days, total }: Readonly<{ days: CauseDetail["days"]; total: number }>) {
  const { i18n, t } = useText();
  const [pointed, setPointed] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(({ count }) => count));
  const [first] = days;
  const shown = pointed === null ? undefined : days[pointed];
  const dayText = (date: string) =>
    i18n.date(`${date}T12:00:00Z`, { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <section>
      <h2>
        {t("cause.byDay")}
        <span className="qbs-day-text">
          {shown && t("cause.onDay", { day: dayText(shown.date), count: shown.count })}
        </span>
      </h2>
      <figure
        className="qbs-chart"
        onMouseLeave={() => {
          setPointed(null);
        }}
      >
        <div role="img" aria-label={t("cause.chart", { count: total })}>
          {days.map(({ date, count }, index) => (
            <span
              key={date}
              data-pointed={index === pointed}
              data-now={index === days.length - 1}
              onMouseEnter={() => {
                setPointed(index);
              }}
            >
              {count > 0 && (count === max || index === days.length - 1) && (
                <b className="qbs-num">{count}</b>
              )}
              <i style={{ height: `${String(Math.round((count / max) * 78))}%` }} />
            </span>
          ))}
        </div>
        <figcaption>
          <span>{first && dayText(first.date)}</span>
          <span>{t("time.today")}</span>
        </figcaption>
      </figure>
    </section>
  );
}

function Figures({ cause }: Readonly<{ cause: CauseDetail }>) {
  const { i18n, t } = useText();
  const { detector } = useOptions();
  const { counts } = cause;
  const figures = [
    {
      name: t("cause.openNow"),
      value: i18n.number(counts.open),
      note: counts.open > 0 ? t("cause.unanswered", { count: counts.unanswered }) : "",
    },
    {
      name: t("causes.by.recent"),
      value: i18n.number(counts.recent),
      note: t("cause.previous", { count: counts.previous }),
    },
    {
      name: t("causes.by.time"),
      value: counts.medianMinutes === null ? "–" : typical(i18n, counts.medianMinutes),
      note:
        counts.medianMinutes === null
          ? t("cause.noneTimed")
          : t("cause.typical", { count: counts.resolved }),
    },
    {
      name: capital(t("cause.accuracy", { detector: i18n.text(detector) })),
      value:
        counts.reviewed === 0
          ? "–"
          : i18n.number(counts.matched / counts.reviewed, { style: "percent" }),
      note:
        counts.reviewed === 0
          ? t("cause.noReviews")
          : t("cause.matched", { matched: counts.matched, reviewed: counts.reviewed }),
    },
  ];
  return (
    <dl className="qbs-figures">
      {figures.map(({ name, value, note }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
          <dd>{note}</dd>
        </div>
      ))}
    </dl>
  );
}

const Hollow = ({ children }: Readonly<{ children: string }>) => (
  <p className="qbs-soft">{children}</p>
);

function CauseBody({ cause }: Readonly<{ cause: CauseDetail }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const now = useNow();
  const { data: board } = useBoard();
  const { counts, knownSolution, replies, solutions } = cause;
  const places = placesOf(i18n, options, cause.places);
  const open = sortCards(
    (board?.incidents ?? []).filter((card) => card.cause.id === cause.id && isOpen(card)),
    "due",
  );
  const steps = options.processes.find(({ id }) => id === cause.process);
  const step = steps?.steps.find(({ id }) => id === cause.step);
  const dataNames = cause.requiredData.map(
    (key) => i18n.text(options.data.find((entry) => entry.key === key)?.label) || key,
  );
  const resolver = cause.resolverName ?? t(`resolver.${cause.resolver}`);
  const rules = [
    { name: t("board.process"), value: i18n.text(steps?.label) || cause.process },
    ...(step ? [{ name: t("cause.step"), value: i18n.text(step.label) }] : []),
    { name: t("cause.severity"), value: t(`severity.${cause.severity}`) },
    {
      name: t("deadline.firstResponse"),
      value: term(i18n, cause.firstResponseMinutes, options.workday),
    },
    { name: t("deadline.solution"), value: term(i18n, cause.solutionMinutes, options.workday) },
    { name: t("cause.resolver"), value: resolver },
    ...(dataNames.length > 0 ? [{ name: t("panel.data"), value: i18n.list(dataNames) }] : []),
  ];
  const solved = solutions.reduce((sum, { count }) => sum + count, 0);
  return (
    <div className="qbs-cause">
      <div className="qbs-cause-main">
        <Figures cause={cause} />
        <DayChart days={cause.days} total={counts.recent} />
        {places.length > 0 && (
          <section>
            <h2>{t("causes.where")}</h2>
            <ul className="qbs-places">
              {places.map(({ key, icon, name, detail, count }) => (
                <li key={key}>
                  {icon ? <PlaceIcon name={icon} size={15} /> : <span />}
                  <span>
                    <b>{name}</b> {detail}
                  </span>
                  <span className="qbs-track">
                    <i style={share(count, counts.recent)} />
                  </span>
                  <span className="qbs-num">{count}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h2>
            {t("cause.replies")}
            <Go to={`/causes/${cause.id}/replies/new`} className="qbs-link qbs-end">
              {t("cause.addReply")}
            </Go>
          </h2>
          {replies.length > 0 ? (
            <ul className="qbs-replies">
              {replies.map(({ id, name, subject, uses }) => (
                <li key={id}>
                  <Go to={`/causes/${cause.id}/replies/${id}`}>
                    <b>{name}</b>
                    <span className="qbs-cut">{subject}</span>
                    <span className="qbs-num">{t("cause.uses", { count: uses })}</span>
                    <ChevronRight {...line(15)} />
                  </Go>
                </li>
              ))}
            </ul>
          ) : (
            <Hollow>{t("cause.noReplies")}</Hollow>
          )}
        </section>
        <div className="qbs-halves">
          <section>
            <h2>{t("cause.solution")}</h2>
            {knownSolution ? (
              <ol className="qbs-solution">
                {knownSolution
                  .split("\n")
                  .filter((text) => text.trim() !== "")
                  .map((text) => (
                    <li key={text}>{text}</li>
                  ))}
              </ol>
            ) : (
              <Hollow>{t("cause.noSolution")}</Hollow>
            )}
          </section>
          <section>
            <h2>{t("cause.solvedBy")}</h2>
            {solutions.length > 0 ? (
              <ul className="qbs-places qbs-solved">
                {solutions.map(({ text, count }) => (
                  <li key={text}>
                    <span>{text}</span>
                    <span className="qbs-num">{count}</span>
                    <span className="qbs-track">
                      <i style={share(count, solved)} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Hollow>{t("cause.noneSolved")}</Hollow>
            )}
          </section>
        </div>
      </div>
      <aside className="qbs-cause-side">
        {open.length > 0 && (
          <section>
            <h2>{t("cause.openCases")}</h2>
            <ul className="qbs-people">
              {open.map((card) => (
                <li key={card.id}>
                  <Go to={`/incidents/${card.id}`}>
                    <StatusIcon status={card.status} size={14} />
                    <span className="qbs-cut">{personName(card)}</span>
                    <span className="qbs-end" />
                    <DueText card={card} now={now} />
                  </Go>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h2>{t("cause.rules")}</h2>
          <dl className="qbs-rules">
            {rules.map(({ name, value }) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <h2>{t("cause.code")}</h2>
          <p className="qbs-code">{cause.code}</p>
          {cause.codes.map((code) => (
            <p key={code} className="qbs-code qbs-old-code">
              {code}
              <span>{t("cause.oldCode")}</span>
            </p>
          ))}
        </section>
      </aside>
    </div>
  );
}

/** The pages above the one of a cause, or of something of a cause. */
export function useCausePath(cause?: Pick<CauseDetail, "id" | "title">) {
  const { t } = useText();
  return [
    ["", t("board.title")],
    ["/causes", t("causes.title")],
    ...(cause ? [[`/causes/${cause.id}`, cause.title] as const] : []),
  ] as const;
}

/** Shown while a cause is read, or when it is not there. */
export function CauseState({ status }: Readonly<{ status?: number }>) {
  const { t } = useText();
  if (status === undefined) return <Loading label={t("causes.loading")} />;
  return (
    <Empty
      icon={CloudOff}
      title={t(status === 404 ? "cause.notFound" : "causes.failed")}
      text={t(status === 404 ? "cause.notFoundHint" : "causes.failedHint")}
    >
      <Go to="/causes" className={buttonLook("secondary")}>
        {t("action.back", { name: t("causes.title") })}
      </Go>
    </Empty>
  );
}

export function CausePage({ id }: Readonly<{ id: string }>) {
  const { t } = useText();
  const { processes } = useOptions();
  const go = useGo();
  const path = useCausePath();
  const { data: cause, error } = useCause(id);
  const [opened, setOpened] = useState<"edit" | "merge" | null>(null);
  if (!cause) return <CauseState {...(error ? { status: error.status } : {})} />;
  const close = () => {
    setOpened(null);
  };
  const isSystem = processes.some((process) => process.id === cause.process && process.system);
  return (
    <>
      <header className="qbs-page-head">
        <Crumbs path={path} />
        <div className="qbs-title qbs-title-cause">
          <h1>{cause.title}</h1>
          <span className="qbs-end" />
          {!cause.unclassified && (
            <>
              <ActionButton
                look="ghost"
                icon={Merge}
                onClick={() => {
                  setOpened("merge");
                }}
              >
                {t("merge.open")}
              </ActionButton>
              <ActionButton
                icon={Pencil}
                onClick={() => {
                  setOpened("edit");
                }}
              >
                {t("action.edit")}
              </ActionButton>
              {cause.counts.open > 1 && !isSystem && (
                <Go to={`/group?cause=${cause.id}`} className={buttonLook("primary")}>
                  <Mail {...line(15)} />
                  <span>{t("cause.replyAll")}</span>
                </Go>
              )}
            </>
          )}
        </div>
        {cause.explanation && <p className="qbs-what">{cause.explanation}</p>}
      </header>
      <CauseBody cause={cause} />
      {opened === "edit" && <CauseDialog cause={cause} onSaved={close} onClose={close} />}
      {opened === "merge" && (
        <MergeDialog
          cause={cause}
          onClose={close}
          onMerged={(kept) => {
            go(`/causes/${kept}`, { replace: true });
          }}
        />
      )}
    </>
  );
}
