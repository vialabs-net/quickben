"use client";

import { CircleCheck, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { paths, useBoard } from "./api";
import { isOpen, sortCards } from "./board";
import { useCausePath } from "./cause-page";
import { CausePicker, useCauseChoices } from "./cause-picker";
import { Go, useNow, useOptions, useText } from "./context";
import { CauseDialog } from "./dialogs";
import { capital, factValues, personName } from "./format";
import { line } from "./icons";
import { useCaseOperations } from "./operations";
import { buttonLook, CardPlace, Crumbs, DueText, Empty, Loading, Steps } from "./parts";
import { rankCauses } from "./search";

import type { Card } from "../schemas";

const IDEAS = 4;

function Classify({ card, onDone }: Readonly<{ card: Card; onDone: () => void }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const now = useNow();
  const { send, act, isBusy } = useCaseOperations();
  const [creating, setCreating] = useState<string | null>(null);
  const choices = useCauseChoices(card.process, card.step);
  const ideas = rankCauses(card, choices).slice(0, IDEAS);
  const process = options.processes.find(({ id }) => id === card.process);
  const step = process?.steps.find(({ id }) => id === card.step);
  const choose = async (cause: string) => {
    const path = `${paths.incident(card.id)}/cause`;
    if (await act(() => send("PUT", path, { cause }))) onDone();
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
          {personName(card)}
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
  const { i18n, t } = useText();
  const { detector } = useOptions();
  const now = useNow();
  const { data } = useBoard();
  const [chosen, setChosen] = useState<string | null>(null);
  const cards = sortCards(
    (data?.incidents ?? []).filter((card) => card.cause.unclassified && isOpen(card)),
    "due",
  );
  const index = Math.max(
    0,
    cards.findIndex(({ id }) => id === chosen),
  );
  const current = cards[index];
  const stepTo = (card: Card | undefined) =>
    card
      ? () => {
          setChosen(card.id);
        }
      : null;
  return (
    <>
      <header className="qbs-page-head">
        <Crumbs path={useCausePath()}>
          <span className="qbs-end" />
          <span className="qbs-narrow-only">
            <Steps
              place={index + 1}
              count={cards.length}
              previous={stepTo(cards[index - 1])}
              next={stepTo(cards[index + 1])}
            />
          </span>
        </Crumbs>
        <div className="qbs-title">
          <div>
            <h1>{t("cause.unclassified")}</h1>
            {cards.length > 0 && <span className="qbs-total qbs-num">{cards.length}</span>}
          </div>
        </div>
        <p className="qbs-what">
          {capital(t("unclassified.what", { detector: i18n.text(detector) }))}
        </p>
      </header>
      {!data && <Loading label={t("board.loading")} />}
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
                    <b className="qbs-cut">{personName(card)}</b>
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
              setChosen(cards[index + 1]?.id ?? null);
            }}
          />
        </div>
      )}
      {data && !current && (
        <Empty
          icon={CircleCheck}
          title={t("unclassified.none")}
          text={t("unclassified.noneHint", { detector: i18n.text(detector) })}
        >
          <Go to="" className={buttonLook("secondary")}>
            {t("action.back", { name: t("board.title") })}
          </Go>
        </Empty>
      )}
    </>
  );
}
