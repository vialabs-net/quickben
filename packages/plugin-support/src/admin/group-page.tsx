"use client";

import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Lock,
  Mail,
  MailX,
  Tag,
  TrendingUp,
} from "lucide-react";
import { useState } from "react";

import { isEmptyDocument } from "../message";

import { useBoard, useCause } from "./api";
import { RISING_HOURS, risingCount, sortCards } from "./board";
import { CauseState } from "./cause-page";
import { ReplyMenu, Sheet } from "./composer";
import { Go, useNow, useOptions, useRoute, useSupport, useText } from "./context";
import { GroupDialog } from "./dialogs";
import { line } from "./icons";
import { startFrom } from "./message";
import { useCaseOperations } from "./operations";
import {
  ActionButton,
  buttonLook,
  CardPlace,
  Crumb,
  DueText,
  Empty,
  IconButton,
  Tabs,
} from "./parts";
import { PreviewFrame, usePreview } from "./preview";

import type { Card, CauseDetail, GroupResult } from "../schemas";
import type { ReactNode } from "react";

const personOf = ({ name, email, number }: Card) => name ?? email ?? `#${String(number)}`;

interface Sent {
  readonly ids: readonly string[];
  readonly result: GroupResult;
}

function Person({
  card,
  before,
  note,
  isBad,
}: Readonly<{ card: Card; before: ReactNode; note?: string; isBad: boolean }>) {
  return (
    <>
      <label>
        {before}
        <span className="qbs-person">
          <b className="qbs-cut">{personOf(card)}</b>
          <CardPlace card={card} />
        </span>
      </label>
      {note && (
        <span className="qbs-person-note" data-tone={isBad ? "bad" : undefined}>
          {note}
          {isBad && <Go to={`/incidents/${card.id}`}>#{card.number}</Go>}
        </span>
      )}
    </>
  );
}

function Finished({ sent, onRetry }: Readonly<{ sent: Sent; onRetry: () => void }>) {
  const { t } = useText();
  const { failed, pending, sent: count } = sent.result;
  const isGood = failed.length === 0 && pending === 0;
  const Icon = isGood ? CircleCheck : MailX;
  return (
    <div className="qbs-finished" role="status">
      <Icon {...line(28)} />
      <strong>{t("group.sent", { count })}</strong>
      {failed.length > 0 && <p>{t("group.failed", { count: failed.length })}</p>}
      {pending > 0 && <p>{t("group.pending", { count: pending })}</p>}
      {isGood && <p>{t("group.after")}</p>}
      <div>
        {failed.length > 0 && (
          <ActionButton look="primary" onClick={onRetry}>
            {t("action.retry")}
          </ActionButton>
        )}
        <Go to="" className={buttonLook("secondary")}>
          {t("board.back")}
        </Go>
      </div>
    </div>
  );
}

function Group({ cause, cards }: Readonly<{ cause: CauseDetail; cards: readonly Card[] }>) {
  const { i18n, t } = useText();
  const { channels, groupLimit } = useOptions();
  const { notify } = useSupport();
  const now = useNow();
  const { send, run, isBusy } = useCaseOperations();
  const channel = channels.find(({ group, format }) => group && format === "email");
  const [written, setWritten] = useState(() => startFrom(channel?.id ?? "", cause.replies[0]));
  const [version, setVersion] = useState(0);
  const [isUnfinished, setUnfinished] = useState(false);
  const isWritten = ({ status }: Card) => status === "waiting";
  const [left, setLeft] = useState<ReadonlySet<string>>(
    () => new Set(cards.filter(isWritten).map(({ id }) => id)),
  );
  const [panel, setPanel] = useState<"people" | "preview">("people");
  const [part, setPart] = useState<"people" | "reply" | "preview">("people");
  const [shown, setShown] = useState(0);
  const [isConfirming, setConfirming] = useState(false);
  const [batch, setBatch] = useState(() => crypto.randomUUID());
  const [sent, setSent] = useState<Sent | null>(null);
  // The cases of a finished batch, which leave the board when someone resolves them.
  const [everyone] = useState(cards);

  const people = sent ? everyone.filter(({ id }) => sent.ids.includes(id)) : cards;
  const chosen = people.filter(({ id }) => !left.has(id)).map(({ id }) => id);
  const { preview, isBroken } = usePreview(
    channel && chosen.length > 0 && !sent
      ? {
          channel: channel.id,
          subject: written.subject,
          body: written.body,
          incidents: chosen,
          sample: chosen[shown % chosen.length] ?? "",
        }
      : null,
  );
  const recipients = preview?.recipients.length ?? 0;
  const excluded = new Map(preview?.excluded.map(({ id, reason }) => [id, reason]));
  const isReady =
    !isBusy &&
    channel !== undefined &&
    chosen.length > 0 &&
    chosen.length <= groupLimit &&
    written.subject.trim() !== "" &&
    !isEmptyDocument(written.body) &&
    !isUnfinished;
  const reply = {
    channel: written.channel,
    subject: written.subject,
    body: written.body,
    ...(written.reply ? { reply: written.reply } : {}),
  };
  const submit = async (ids: readonly string[], confirmedRecipients: number, key: string) => {
    const result = await run(() =>
      send<GroupResult>("POST", "/support/replies", {
        ...reply,
        incidents: ids,
        batch: key,
        confirmedRecipients,
      }),
    );
    setConfirming(false);
    if (!result) return;
    setSent({ ids, result });
    setPart("people");
    setPanel("people");
    setBatch(crypto.randomUUID());
  };
  const test = async () => {
    const [incident] = chosen;
    const result = await run(() =>
      send<{ to: string; error: string | null }>("POST", "/support/replies/test", {
        ...reply,
        incident,
      }),
    );
    if (!result) return;
    if (result.error === null) notify({ text: t("notice.tested", { address: result.to }) });
    else notify({ text: t("notice.testFailed", { error: result.error }), tone: "bad" });
  };
  const rising = risingCount(cards, Math.max(1, Math.round(cause.counts.previous / 30)), now);
  const sample = everyone.find(({ id }) => id === chosen[shown % Math.max(1, chosen.length)]);
  const step = (by: 1 | -1) => () => {
    setShown((shown + by + chosen.length) % chosen.length);
  };
  const tooMany = chosen.length > groupLimit;
  const sendButton = (
    <ActionButton
      look="primary"
      disabled={!isReady}
      onClick={() => {
        setConfirming(true);
      }}
    >
      {t("group.review", { count: chosen.length })}
    </ActionButton>
  );
  const noteOf = (card: Card) => {
    if (sent) {
      const failure = sent.result.failed.find(({ incident }) => incident === card.id);
      return failure ? t("event.notSent") : t("group.done");
    }
    const reason = excluded.get(card.id);
    if (reason && !left.has(card.id)) return t(`excluded.${reason}`);
    return isWritten(card) ? t("group.written") : undefined;
  };
  const markOf = (card: Card) => {
    if (!sent) {
      return (
        <input
          type="checkbox"
          checked={!left.has(card.id)}
          onChange={() => {
            const next = new Set(left);
            if (!next.delete(card.id)) next.add(card.id);
            setLeft(next);
          }}
        />
      );
    }
    const isBad = sent.result.failed.some(({ incident }) => incident === card.id);
    const Icon = isBad ? MailX : Check;
    return (
      <span className="qbs-person-mark" data-tone={isBad ? "bad" : undefined}>
        <Icon {...line(15)} />
      </span>
    );
  };
  const view = part === "preview" ? "preview" : panel;

  return (
    <>
      <header className="qbs-page-head">
        <div className="qbs-crumbs">
          <Go to="" className="qbs-icon-btn" aria-label={t("board.back")}>
            <ArrowLeft {...line(17)} />
          </Go>
          <Go to="" className="qbs-crumb-link">
            {t("board.title")}
          </Go>
          <ChevronRight {...line(13)} />
          <Crumb>{t("group.crumb")}</Crumb>
        </div>
        <div className="qbs-title">
          <div>
            <h1>{t("group.title", { count: people.length })}</h1>
            {people[0] && <DueText card={people[0]} now={now} />}
          </div>
        </div>
        <div className="qbs-cause-line">
          <Tag {...line(15)} />
          <Go to={`/causes/${cause.id}`} className="qbs-cause-title">
            {cause.title}
          </Go>
          {rising > 0 && (
            <span className="qbs-soft qbs-with-icon">
              <TrendingUp {...line(14)} />
              {t("flag.risingTitle", { count: rising, hours: RISING_HOURS })}
            </span>
          )}
        </div>
        <Tabs
          className="qbs-tabs qbs-phone-tabs"
          label={t("case.parts")}
          options={(["people", "reply", "preview"] as const).map((id) => ({
            id,
            label: t(`group.part.${id}`),
          }))}
          value={part}
          onChange={setPart}
        />
      </header>
      <div className="qbs-case qbs-group" data-part={part === "people" ? "data" : part}>
        <section className="qbs-main" aria-label={t("group.message")}>
          {sent ? (
            <Finished
              sent={sent}
              onRetry={() => {
                const failed = sent.result.failed.map(({ incident }) => incident);
                void submit(failed, failed.length, batch);
              }}
            />
          ) : (
            <div className="qbs-composer" data-channel="email">
              <header>
                <h2>
                  <Mail {...line(15)} />
                  {t("group.each")}
                </h2>
                <span className="qbs-end" />
                <ReplyMenu
                  process={cause.process}
                  cause={cause.id}
                  replies={cause.replies}
                  value={written.reply}
                  onSelect={(chosenReply) => {
                    setWritten(startFrom(written.channel, chosenReply));
                    setVersion(version + 1);
                    setUnfinished(false);
                  }}
                />
              </header>
              {channel?.notice && (
                <p className="qbs-composer-notice">{i18n.text(channel.notice)}</p>
              )}
              <Sheet
                written={written}
                version={version}
                values={null}
                onChange={(change, unfinished) => {
                  setWritten({ ...written, ...change });
                  if (unfinished !== undefined) setUnfinished(unfinished);
                }}
              />
              <footer>
                <span className="qbs-state" data-tone={tooMany ? "bad" : undefined}>
                  <Lock {...line(13)} />
                  <span>
                    {tooMany ? t("error.too_many", { limit: groupLimit }) : t("group.private")}
                  </span>
                </span>
                <span className="qbs-end" />
                <ActionButton look="ghost" disabled={!isReady} onClick={() => void test()}>
                  {t("composer.test")}
                </ActionButton>
                {sendButton}
              </footer>
            </div>
          )}
        </section>
        <aside className="qbs-side" aria-label={t("group.peopleAndPreview")}>
          <div className="qbs-side-head">
            <Tabs
              className="qbs-tabs"
              label={t("case.panel")}
              options={(["people", "preview"] as const).map((id) => ({
                id,
                label: t(`group.part.${id}`),
              }))}
              value={panel}
              onChange={setPanel}
            />
          </div>
          {view === "people" ? (
            <div className="qbs-facts qbs-group-people">
              {!sent && (
                <label className="qbs-everyone">
                  <input
                    type="checkbox"
                    ref={(element) => {
                      if (element) element.indeterminate = left.size > 0 && chosen.length > 0;
                    }}
                    checked={chosen.length === people.length}
                    onChange={() => {
                      const isAll = chosen.length === people.length;
                      setLeft(new Set(isAll ? people.map(({ id }) => id) : []));
                    }}
                  />
                  <span>{t("group.chosen", { count: chosen.length, total: people.length })}</span>
                </label>
              )}
              <ul>
                {people.map((card) => {
                  const note = noteOf(card);
                  const isBad =
                    sent?.result.failed.some(({ incident }) => incident === card.id) ?? false;
                  return (
                    <li key={card.id} data-out={left.has(card.id) || undefined}>
                      <Person
                        card={card}
                        before={markOf(card)}
                        isBad={isBad}
                        {...(note === undefined ? {} : { note })}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="qbs-preview">
              {chosen.length > 1 && sample && (
                <div className="qbs-pager">
                  <IconButton
                    icon={ChevronLeft}
                    label={t("group.previousPerson")}
                    onClick={step(-1)}
                  />
                  <span>
                    <b>{personOf(sample)}</b>{" "}
                    {t("case.place", { place: (shown % chosen.length) + 1, count: chosen.length })}
                  </span>
                  <IconButton icon={ChevronRight} label={t("group.nextPerson")} onClick={step(1)} />
                </div>
              )}
              {chosen.length > 0 ? (
                <PreviewFrame preview={preview} isBroken={isBroken} device="phone" />
              ) : (
                <p className="qbs-hint">{t("group.nobody")}</p>
              )}
            </div>
          )}
        </aside>
      </div>
      {!sent && <footer className="qbs-phone-footer">{sendButton}</footer>}
      {isConfirming && preview && (
        <GroupDialog
          preview={preview}
          subject={preview.sample?.subject ?? written.subject}
          isBusy={isBusy}
          onClose={() => {
            setConfirming(false);
          }}
          onSubmit={() => void submit(chosen, recipients, batch)}
        />
      )}
    </>
  );
}

function GroupOrNothing({
  cause,
  cards,
}: Readonly<{ cause: CauseDetail; cards: readonly Card[] }>) {
  const { t } = useText();
  // Once it is open it stays, also when the last case is resolved.
  const [hasPeople] = useState(cards.length > 0);
  return hasPeople ? (
    <Group cause={cause} cards={cards} />
  ) : (
    <Empty icon={Clock} title={t("group.empty")} text={t("group.emptyHint")}>
      <Go to={`/causes/${cause.id}`} className={buttonLook("secondary")}>
        {t("group.cause")}
      </Go>
    </Empty>
  );
}

/** Write to everyone stopped by the same cause. Each person gets an email of their own. */
export function GroupPage() {
  const id = useRoute().params.get("cause");
  const { data: cause, error } = useCause(id);
  const { data: board } = useBoard();
  if (id === null) return <CauseState status={404} />;
  if (!cause || !board) return <CauseState {...(error ? { status: error.status } : {})} />;
  const cards = sortCards(
    board.incidents.filter((card) => card.cause.id === id && card.status !== "resolved"),
    "due",
  );
  return <GroupOrNothing key={id} cause={cause} cards={cards} />;
}
