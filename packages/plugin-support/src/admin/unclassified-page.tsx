"use client";

import { CircleCheck, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { paths, useBoard } from "./api";
import { sortCards } from "./board";
import { CauseCrumbs } from "./cause-page";
import { CausePicker, useCauseChoices } from "./cause-picker";
import { Go, useNow, useOptions, useText } from "./context";
import { CauseDialog } from "./dialogs";
import { factValues } from "./format";
import { line } from "./icons";
import { useCaseOperations } from "./operations";
import { buttonLook, CardPlace, DueText, Empty } from "./parts";
import { rankCauses } from "./search";

import type { Card } from "../schemas";

const IDEAS = 4;

function Classify({ card, onDone }: Readonly<{ card: Card; onDone: () => void }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const now = useNow();
  const { send, run, isBusy } = useCaseOperations();
  const [creating, setCreating] = useState<string | null>(null);
  const choices = useCauseChoices(card.process, card.step);
  const ideas = rankCauses(card, choices).slice(0, IDEAS);
  const process = options.processes.find(({ id }) => id === card.process);
  const step = process?.steps.find(({ id }) => id === card.step);
  const choose = async (cause: string) => {
    const isDone = await run(async () => {
      await send("PUT", `${paths.incident(card.id)}/cause`, { cause });
      return true;
    });
    if (isDone) onDone();
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { target } = event;
      const isTyping =
        target instanceof Element && target.closest("input, textarea, [popover], dialog");
      if (isTyping || event.metaKey || event.ctrlKey || event.altKey) return;
      const idea = ideas[Number(event.key) - 1];
      if (idea) void choose(idea.cause.id);
    };
    globalThis.addEventListener("keydown", press);
    return () => {
      globalThis.removeEventListener("keydown", press);
    };
  });
  const facts = [
    { key: "process", label: t("board.process"), value: i18n.text(process?.label) },
    ...(step ? [{ key: "step", label: t("cause.step"), value: i18n.text(step.label) }] : []),
    ...factValues(i18n, options, card.facts),
  ];
  return (
    <section className="qbs-classify" aria-label={t("unclassified.classify")}>
      <div>
        <p className="qbs-classify-who">
          {card.name ?? card.email ?? card.number}
          <DueText card={card} now={now} />
          <Go to={`/incidents/${card.id}`} className="qbs-link qbs-end">
            {t("unclassified.see")}
          </Go>
        </p>
        <blockquote>
          {card.summary ? t("text.quote", { text: card.summary }) : t("unclassified.noStory")}
        </blockquote>
        <dl>
          {facts.map(({ key, label, value }) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <h2>{t("unclassified.which")}</h2>
        <div className="qbs-ideas">
          {ideas.map(({ cause, words }, index) => (
            <button
              key={cause.id}
              type="button"
              disabled={isBusy}
              onClick={() => void choose(cause.id)}
            >
              <kbd>{index + 1}</kbd>
              <span>
                <b>{cause.title}</b>
                <i>
                  {words.length > 0
                    ? t("unclassified.because", { words: i18n.list(words) })
                    : cause.explanation}
                </i>
              </span>
            </button>
          ))}
          <CausePicker
            process={card.process}
            step={card.step}
            label={t("unclassified.other")}
            className="qbs-idea-other"
            button={
              <>
                <Search {...line(16)} />
                <b>{t("unclassified.other")}</b>
              </>
            }
            onSelect={({ id }) => void choose(id)}
            onCreate={setCreating}
          />
        </div>
      </div>
      {creating !== null && (
        <CauseDialog
          title={creating}
          process={card.process}
          action={t("cause.createAndUse")}
          onClose={() => {
            setCreating(null);
          }}
          onSaved={(id) => void choose(id)}
        />
      )}
    </section>
  );
}

/** The cases without a cause, one after the other. */
export function UnclassifiedPage() {
  const { t } = useText();
  const now = useNow();
  const { data } = useBoard();
  const [chosen, setChosen] = useState<string | null>(null);
  const cards = sortCards(
    (data?.incidents ?? []).filter(
      ({ cause, status }) => cause.unclassified && status !== "resolved",
    ),
    "due",
  );
  const current = cards.find(({ id }) => id === chosen) ?? cards[0];
  return (
    <>
      <header className="qbs-page-head">
        <CauseCrumbs />
        <div className="qbs-title">
          <div>
            <h1>{t("cause.unclassified")}</h1>
            {cards.length > 0 && <span className="qbs-total qbs-num">{cards.length}</span>}
          </div>
        </div>
        <p className="qbs-what">{t("unclassified.what")}</p>
      </header>
      {!data && <div className="qbs-loading" aria-busy="true" aria-label={t("board.loading")} />}
      {current && (
        <div className="qbs-unclassified">
          <ul aria-label={t("unclassified.cases")}>
            {cards.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  aria-current={card.id === current.id}
                  onClick={() => {
                    setChosen(card.id);
                  }}
                >
                  <span className="qbs-unclassified-top">
                    <b className="qbs-cut">{card.name ?? card.email ?? card.number}</b>
                    <DueText card={card} now={now} />
                  </span>
                  <span>{card.summary && t("text.quote", { text: card.summary })}</span>
                  <CardPlace card={card} />
                </button>
              </li>
            ))}
          </ul>
          <Classify
            key={current.id}
            card={current}
            onDone={() => {
              const index = cards.findIndex(({ id }) => id === current.id);
              setChosen(cards[index + 1]?.id ?? null);
            }}
          />
        </div>
      )}
      {data && !current && (
        <Empty icon={CircleCheck} title={t("unclassified.none")} text={t("unclassified.noneHint")}>
          <Go to="" className={buttonLook("secondary")}>
            {t("board.back")}
          </Go>
        </Empty>
      )}
    </>
  );
}
