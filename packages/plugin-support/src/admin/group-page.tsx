"use client";

import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock,
  Lock,
  Mail,
  MailX,
  Send,
  Tag,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { isEmptyDocument } from "../message";

import { useBoard, useCause } from "./api";
import { isOpen, risingOf, sortCards } from "./board";
import { CauseState } from "./cause-page";
import { Outcome, ReplyMenu, Sheet } from "./composer";
import { Go, useGo, useNow, useOptions, useRoute, useSupport, useText } from "./context";
import { ContactDialog, DatumDialog, GroupDialog, useExclusionText } from "./dialogs";
import { firstName, personName, tallyOf } from "./format";
import { line } from "./icons";
import { startFrom } from "./message";
import { useCaseOperations } from "./operations";
import {
  ActionButton,
  buttonLook,
  CardPlace,
  Crumbs,
  DueText,
  Empty,
  IconButton,
  Tabs,
} from "./parts";
import { PreviewFrame, usePreview } from "./preview";

import type { Card, CauseDetail, GroupResult, ReplyPreview } from "../schemas";
import type { SupportText } from "./context";
import type { Written } from "./message";
import type { Delivery } from "./outbox";

type Exclusion = ReplyPreview["excluded"][number];

/** They stay out until someone corrects it. */
const fixes = {
  unreachable: "group.addEmail",
  bounced: "group.fixEmail",
  incomplete: "group.complete",
} as const;

interface PersonState {
  readonly icon: LucideIcon;
  readonly text: string;
  readonly isBad?: boolean;
}

function stateOf(t: SupportText, { result, sending }: Delivery, id: string): PersonState {
  if (!result && sending?.includes(id)) return { icon: Send, text: t("outbox.leaving") };
  return result?.failed.some(({ incident }) => incident === id)
    ? { icon: MailX, text: t("event.notSent"), isBad: true }
    : { icon: Check, text: t("group.done") };
}

/** What happened with the email of the group. */
function GroupOutcome({
  delivery: { ids, sending = ids, isSending = false, result },
  canRetry,
  onUndo,
  onRetry,
  onLeave,
}: Readonly<{
  delivery: Delivery;
  canRetry: boolean;
  onUndo: () => void;
  onRetry: () => void;
  onLeave: () => void;
}>) {
  const { i18n, t } = useText();
  if (!result) {
    return (
      <Outcome
        icon={Send}
        title={t("group.sending", { count: sending.length })}
        text={t("group.canUndo")}
      >
        {!isSending && <ActionButton onClick={onUndo}>{t("action.undo")}</ActionButton>}
      </Outcome>
    );
  }
  const { sent, pending, failed } = result;
  const isBad = failed.length > 0;
  const total = t("group.sent", { count: sent });
  const texts = [
    isBad && t("group.retryHint"),
    pending > 0 && t("group.pending", { count: pending }),
    !isBad && pending === 0 && t("group.after"),
  ];
  return (
    <Outcome
      icon={isBad ? MailX : CircleCheck}
      tone={isBad ? "bad" : null}
      title={isBad ? i18n.list([total, t("group.failed", { count: failed.length })]) : total}
      text={texts.filter(Boolean).join(" ")}
    >
      <ActionButton onClick={onLeave}>{t("action.back", { name: t("board.title") })}</ActionButton>
      {isBad && (
        <ActionButton look="primary" disabled={!canRetry} onClick={onRetry}>
          {t("group.retry")}
        </ActionButton>
      )}
    </Outcome>
  );
}

/** One person: to choose them, or to read what they got. */
function Person({
  card,
  state,
  note,
  isIn,
  isRead,
  isBounced,
  fix,
  canChoose,
  onSelect,
  onFix,
}: Readonly<{
  card: Card;
  /** Once it is sent. */
  state: PersonState | null;
  note: string | undefined;
  isIn: boolean;
  isRead: boolean;
  isBounced: boolean;
  /** What is missing to write to them. */
  fix: keyof typeof fixes | null;
  canChoose: boolean;
  onSelect: () => void;
  onFix: () => void;
}>) {
  const { t } = useText();
  const Icon = state?.icon;
  const isBad = state ? state.isBad : isBounced;
  const who = (
    <span className="qbs-person">
      <b className="qbs-cut">{personName(card)}</b>
      <CardPlace card={card} />
    </span>
  );
  return (
    <li data-out={(!state && !isIn) || undefined}>
      {Icon ? (
        <button type="button" aria-current={isRead} onClick={onSelect}>
          <Icon {...line(15)} />
          {who}
        </button>
      ) : (
        <label>
          <input type="checkbox" checked={isIn} disabled={!canChoose} onChange={onSelect} />
          {who}
        </label>
      )}
      <span className="qbs-person-note" data-tone={isBad ? "bad" : undefined}>
        {state ? state.text : note}
        {fix && (
          <button type="button" className="qbs-link" onClick={onFix}>
            {t(fixes[fix])}
          </button>
        )}
      </span>
    </li>
  );
}

const isComplete = ({ subject, body }: Written) => subject.trim() !== "" && !isEmptyDocument(body);

const toggled = (marked: ReadonlySet<string>, id: string): ReadonlySet<string> =>
  new Set(marked.has(id) ? [...marked].filter((other) => other !== id) : [...marked, id]);

const canFix = (reason: Exclusion["reason"] | undefined): reason is keyof typeof fixes =>
  reason !== undefined && Object.hasOwn(fixes, reason);

function GroupTitle({ cause, people }: Readonly<{ cause: CauseDetail; people: readonly Card[] }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const now = useNow();
  const [next] = people;
  const rising = risingOf(cause);
  const devices = tallyOf(i18n, options, people).map(({ value, count }) =>
    t("group.with", { count, value }),
  );
  return (
    <>
      <div className="qbs-title">
        <div>
          <h1>{t("group.title", { count: people.length })}</h1>
          {next && <DueText card={next} now={now} />}
        </div>
      </div>
      <div className="qbs-cause-line">
        <Tag {...line(15)} />
        <Go to={`/causes/${cause.id}`} className="qbs-cause-title">
          {cause.title}
        </Go>
        <span className="qbs-soft">{i18n.list(devices)}</span>
        {rising && (
          <span className="qbs-soft qbs-with-icon">
            <TrendingUp {...line(14)} />
            {t("flag.risingHint", rising)}
          </span>
        )}
      </div>
    </>
  );
}

/** `cards` are the ones of the group when it is opened: whoever comes later is not added. */
function Group({
  cause,
  cards,
  all,
  status,
}: Readonly<{
  cause: CauseDetail;
  cards: readonly Card[];
  all: readonly Card[];
  status: string;
}>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const { outbox } = useSupport();
  const { send, test, isBusy } = useCaseOperations();
  const go = useGo();
  const reasonOf = useExclusionText();
  const channel = options.channels.find(({ group, format }) => group && format === "email");
  const [written, setWritten] = useState(() => startFrom(channel?.id ?? "", cause.replies[0]));
  const [version, setVersion] = useState(0);
  const [isUnfinished, setUnfinished] = useState(false);
  const [marked, setMarked] = useState<ReadonlySet<string>>(
    () => new Set(cards.filter((card) => card.status === status).map(({ id }) => id)),
  );
  const [panel, setPanel] = useState<"people" | "preview">("people");
  const [part, setPart] = useState<"people" | "reply" | "preview">("people");
  const [shown, setShown] = useState(0);
  const [isConfirming, setConfirming] = useState(false);
  const [fixing, setFixing] = useState<Exclusion | null>(null);
  const [seen] = useState(() => cards.map(({ id }) => id));

  const key = `group:${cause.id}`;
  const delivery = outbox.deliveries[key];
  const result = delivery?.result;
  const group = delivery?.ids ?? seen;
  const people = sortCards(
    all.filter(({ id }) => group.includes(id)),
    "due",
  );
  // Everyone is asked for, to know who cannot get it. The marked ones go first.
  const ids = people
    .map(({ id }) => id)
    .toSorted((a, b) => Number(marked.has(b)) - Number(marked.has(a)));
  const message = delivery?.message ?? {
    channel: written.channel,
    subject: written.subject,
    body: written.body,
    ...(written.reply ? { reply: written.reply } : {}),
  };
  const pages = delivery ? ids : ids.filter((id) => marked.has(id));
  const sample = pages[shown % Math.max(1, pages.length)];
  const { preview, isBroken } = usePreview(
    channel && ids.length > 0
      ? {
          channel: message.channel,
          subject: message.subject ?? "",
          body: message.body,
          incidents: ids,
          ...(sample ? { sample } : {}),
        }
      : null,
    people.map(({ updatedAt }) => updatedAt).join(),
  );
  const excluded = new Map(preview?.excluded.map((entry) => [entry.id, entry]));
  const isOut = (id: string) => {
    const reason = excluded.get(id)?.reason;
    return reason === "resolved" || canFix(reason);
  };
  const chosen = ids.filter((id) => marked.has(id) && !isOut(id));
  const recipients = (preview?.recipients ?? []).filter(({ id }) => marked.has(id));
  const isReady = !isBusy && recipients.length > 0 && isComplete(written) && !isUnfinished;

  /** `before` already got it, when it is sent again to the ones that failed. */
  const deliver = (incidents: readonly string[], before = 0) => {
    setPart("people");
    outbox.deliver(
      key,
      { ids: delivery?.ids ?? incidents, sending: incidents, message },
      async (batch) => {
        const sent = await send<GroupResult>("POST", "/support/replies", {
          ...message,
          incidents,
          batch,
          confirmedRecipients: incidents.length,
        });
        return { ...sent, sent: sent.sent + before };
      },
    );
  };
  const again = (result?.failed ?? [])
    .map(({ incident }) => incident)
    .filter((id) => preview?.recipients.some((person) => person.id === id));

  const noteOf = (card: Card) => {
    const exclusion = excluded.get(card.id);
    if (exclusion && (isOut(card.id) || marked.has(card.id))) return reasonOf(exclusion);
    if (card.status === "waiting") return t("group.written");
    return card.status === "in_progress"
      ? [t("status.in_progress"), firstName(card.assignee?.name ?? null)].filter(Boolean).join(", ")
      : undefined;
  };
  const step = (by: 1 | -1) => () => {
    setShown((shown + by + pages.length) % pages.length);
  };
  const reader = people.find(({ id }) => id === sample);
  const pager = pages.length > 1 && reader && (
    <div className="qbs-pager">
      <IconButton icon={ChevronLeft} label={t("group.previousPerson")} onClick={step(-1)} />
      <span>
        <b>{personName(reader)}</b>{" "}
        {t("case.place", { place: (shown % pages.length) + 1, count: pages.length })}
      </span>
      <IconButton icon={ChevronRight} label={t("group.nextPerson")} onClick={step(1)} />
    </div>
  );
  const mail = <PreviewFrame preview={preview} isBroken={isBroken} device="phone" />;
  const sendButton = (
    <ActionButton
      look="primary"
      disabled={!isReady}
      onClick={() => {
        setConfirming(true);
      }}
    >
      {t("group.sendTo", { count: preview ? recipients.length : chosen.length })}
    </ActionButton>
  );
  const view = part === "preview" ? "preview" : panel;
  const marks = people.filter(({ id }) => !isOut(id)).map(({ id }) => id);
  return (
    <>
      <header className="qbs-page-head">
        <Crumbs path={[["", t("board.title")]]} here={t("group.crumb")} />
        <GroupTitle cause={cause} people={people} />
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
          {delivery ? (
            <>
              <GroupOutcome
                delivery={delivery}
                canRetry={again.length > 0}
                onUndo={() => {
                  outbox.undo(key);
                }}
                onRetry={() => {
                  deliver(again, result?.sent);
                }}
                onLeave={() => {
                  outbox.drop(key);
                  go("");
                }}
              />
              <div className="qbs-read">
                {pager}
                {mail}
              </div>
            </>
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
                  onSelect={(reply) => {
                    setWritten(startFrom(written.channel, reply));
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
                <span className="qbs-state">
                  <Lock {...line(13)} />
                  <span>{t("group.private")}</span>
                </span>
                <span className="qbs-end" />
                <ActionButton
                  look="ghost"
                  disabled={!isReady}
                  onClick={() => void test(chosen[0] ?? "", message)}
                >
                  {t("composer.test")}
                </ActionButton>
                {sendButton}
              </footer>
            </div>
          )}
        </section>
        <aside className="qbs-side" aria-label={t("group.peopleAndPreview")}>
          <div className="qbs-side-head">
            {delivery ? (
              <h2>{t("group.part.people")}</h2>
            ) : (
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
            )}
          </div>
          {view === "people" || delivery ? (
            <div className="qbs-facts qbs-group-people">
              {!delivery && (
                <label className="qbs-everyone">
                  <input
                    type="checkbox"
                    ref={(element) => {
                      if (!element) return;
                      element.indeterminate = chosen.length > 0 && chosen.length < marks.length;
                    }}
                    checked={chosen.length > 0 && chosen.length === marks.length}
                    onChange={() => {
                      setMarked(new Set(chosen.length === marks.length ? [] : marks));
                    }}
                  />
                  <span>{t("group.chosen", { count: chosen.length, total: people.length })}</span>
                </label>
              )}
              <ul>
                {people.map((card) => {
                  const { id } = card;
                  const exclusion = excluded.get(id);
                  const reason = exclusion?.reason;
                  const state = delivery ? stateOf(t, delivery, id) : null;
                  return (
                    <Person
                      key={id}
                      card={card}
                      state={state}
                      note={noteOf(card)}
                      isIn={chosen.includes(id)}
                      isRead={id === sample}
                      isBounced={reason === "bounced"}
                      canChoose={!isOut(id)}
                      fix={canFix(reason) && (!state || state.isBad) ? reason : null}
                      onSelect={() => {
                        if (state) setShown(pages.indexOf(id));
                        else setMarked(toggled(marked, id));
                      }}
                      onFix={() => {
                        setFixing(exclusion ?? null);
                      }}
                    />
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="qbs-preview">
              {pager}
              {pages.length > 0 ? mail : <p className="qbs-hint">{t("group.nobody")}</p>}
            </div>
          )}
        </aside>
      </div>
      {!delivery && <footer className="qbs-phone-footer">{sendButton}</footer>}
      {isConfirming && preview && (
        <GroupDialog
          preview={{
            ...preview,
            recipients,
            excluded: preview.excluded.filter(({ id }) => isOut(id) || marked.has(id)),
          }}
          onClose={() => {
            setConfirming(false);
          }}
          onSubmit={() => {
            deliver(recipients.map(({ id }) => id));
          }}
        />
      )}
      {fixing && (
        <FixDialog
          exclusion={fixing}
          email={people.find(({ id }) => id === fixing.id)?.email ?? null}
          onClose={() => {
            setMarked(new Set([...marked, fixing.id]));
            setFixing(null);
          }}
        />
      )}
    </>
  );
}

function FixDialog({
  exclusion: { id, name, number, reason, missing },
  email,
  onClose,
}: Readonly<{ exclusion: Exclusion; email: string | null; onClose: () => void }>) {
  const { i18n, t } = useText();
  const { variables } = useOptions();
  if (reason !== "incomplete") return <ContactDialog incident={{ id, email }} onClose={onClose} />;
  return (
    <DatumDialog
      incident={{ id }}
      title={t("datum.complete", { person: firstName(name) || `#${String(number)}` })}
      fields={missing.map((key) => ({
        key,
        label: i18n.text(variables.find((entry) => entry.key === key)?.label) || key,
        value: null,
      }))}
      onClose={onClose}
    />
  );
}

/** Write to everyone stopped by the same cause. Each person gets an email of their own. */
export function GroupPage() {
  const { t } = useText();
  const { params } = useRoute();
  const { deliveries } = useSupport().outbox;
  const id = params.get("cause");
  const { data: cause, error } = useCause(id);
  const { data: board } = useBoard();
  // Once it is open it stays, also when the last case is resolved.
  const [opened, setOpened] = useState<string | null>(null);
  if (id === null) return <CauseState status={404} />;
  if (!cause || !board) return <CauseState {...(error ? { status: error.status } : {})} />;
  const cards = board.incidents.filter((card) => card.cause.id === id && isOpen(card));
  if (cards.length > 0 || deliveries[`group:${id}`]) {
    if (opened !== id) setOpened(id);
  } else if (opened !== id) {
    return (
      <Empty icon={Clock} title={t("group.empty")} text={t("group.emptyHint")}>
        <Go to={`/causes/${id}`} className={buttonLook("secondary")}>
          {t("group.cause")}
        </Go>
      </Empty>
    );
  }
  return (
    <Group
      key={id}
      cause={cause}
      cards={cards}
      all={board.incidents}
      status={params.get("status") ?? "new"}
    />
  );
}
