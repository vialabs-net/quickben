"use client";

import { isEmptyDocument } from "@quickben/plugin-templates/email";
import { Sheet } from "@quickben/plugin-templates/email/editor";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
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

import { useBoard, useCause } from "./api";
import { isOpen, risingOf, sortCards } from "./board";
import { CauseState } from "./cause-page";
import { Lost, Outcome, ReplyMenu } from "./composer";
import { calling, Go, useGo, useNow, useOptions, useRoute, useSupport, useText } from "./context";
import { ContactDialog, DatumDialog, GroupDialog, useExclusionText } from "./dialogs";
import { firstName, personName, tallyOf } from "./format";
import { line } from "./icons";
import { startFrom } from "./message";
import { useCaseOperations } from "./operations";
import {
  ActionButton,
  BoxFooter,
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
import type { ReactNode } from "react";

type Exclusion = ReplyPreview["excluded"][number];

/** They stay out until someone corrects it. */
const fixes = {
  unreachable: "action.add",
  bounced: "group.fixEmail",
  incomplete: "group.complete",
} as const;

interface PersonState {
  readonly icon: LucideIcon;
  readonly text: string;
  readonly isBad?: boolean;
}

type State = GroupResult["people"][number]["state"];

/** What is known of a person. Nothing while their message leaves. */
const outcomeOf = ({ result, before, sending }: Delivery, id: string): State | undefined =>
  (result ?? (sending?.includes(id) ? undefined : before?.result))?.people.find(
    ({ incident }) => incident === id,
  )?.state;

function stateOf(t: SupportText, delivery: Delivery, id: string): PersonState {
  const unknown = { icon: CircleHelp, text: t("group.isUnknown") };
  const failed = { icon: MailX, text: t("event.notSent"), isBad: true };
  const states: Record<State, PersonState> = {
    sent: { icon: Check, text: t("group.done") },
    pending: { icon: Clock, text: t("group.isPending") },
    left_out: failed,
    failed,
    unknown,
  };
  const state = outcomeOf(delivery, id);
  if (state) return states[state];
  return delivery.again && !delivery.isSending
    ? unknown
    : { icon: Send, text: t("outbox.leaving") };
}

function GroupOutcome({
  delivery: { ids, sending = ids, isSending = false, result, again },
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
  if (!result && again && !isSending) return <Lost onContinue={again} />;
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
  const count = (...states: State[]) =>
    result.people.filter(({ state }) => states.includes(state)).length;
  const failed = count("failed", "left_out");
  const unknown = count("unknown");
  const pending = count("pending");
  const isBad = failed > 0;
  const icon = unknown + pending > 0 ? CircleHelp : CircleCheck;
  const total = t("group.sent", { count: count("sent") });
  const texts = [
    isBad && t("group.retryHint"),
    unknown > 0 && t("group.unknown", { count: unknown }),
    pending > 0 && t("group.pending", { count: pending }),
  ].filter(Boolean);
  return (
    <Outcome
      icon={isBad ? MailX : icon}
      tone={isBad ? "bad" : null}
      title={isBad ? i18n.list([total, t("group.failed", { count: failed })]) : total}
      text={texts.join(" ") || t("group.after")}
    >
      <ActionButton onClick={onLeave}>{t("action.back", { name: t("board.title") })}</ActionButton>
      {pending > 0 ? (
        <ActionButton look="primary" onClick={again}>
          {t("outbox.continue")}
        </ActionButton>
      ) : (
        isBad && (
          <ActionButton look="primary" disabled={!canRetry} onClick={onRetry}>
            {t("group.retry")}
          </ActionButton>
        )
      )}
    </Outcome>
  );
}

const canFix = (reason: Exclusion["reason"] | undefined): reason is keyof typeof fixes =>
  reason !== undefined && Object.hasOwn(fixes, reason);

/** They cannot be chosen. Someone with the address of another person can. */
const isOut = (exclusion: Exclusion | undefined): boolean =>
  exclusion?.reason === "resolved" || exclusion?.reason === "wrote" || canFix(exclusion?.reason);

function Person({
  card,
  state,
  exclusion,
  isMarked,
  isRead,
  onSelect,
  onFix,
}: Readonly<{
  card: Card;
  state: PersonState | null;
  exclusion: Exclusion | undefined;
  isMarked: boolean;
  isRead: boolean;
  onSelect: () => void;
  onFix: (exclusion: Exclusion) => void;
}>) {
  const { t } = useText();
  const reasonOf = useExclusionText();
  const { status, assignee } = card;
  const isFree = !isOut(exclusion);
  const isIn = isMarked && isFree;
  const isBad = state ? state.isBad : exclusion?.reason === "bounced";
  const Icon = state?.icon;
  const note = () => {
    if (state && !(state.isBad && exclusion?.reason === "resolved")) return state.text;
    if (exclusion && (isMarked || !isFree)) return reasonOf(exclusion);
    if (status === "waiting") return t("group.written");
    if (status === "new" || status === "resolved") return "";
    return [t("status.in_progress"), firstName(assignee?.name ?? null)].filter(Boolean).join(", ");
  };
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
          <input type="checkbox" checked={isIn} disabled={!isFree} onChange={onSelect} />
          {who}
        </label>
      )}
      <span className="qbs-person-note" data-tone={isBad ? "bad" : undefined}>
        {note()}
        {exclusion && canFix(exclusion.reason) && (!state || state.isBad) && (
          <ActionButton look="link" onClick={calling(onFix, exclusion)}>
            {t(fixes[exclusion.reason])}
          </ActionButton>
        )}
      </span>
    </li>
  );
}

interface GroupWritten extends Written {
  readonly isUnfinished?: boolean;
}

function Everyone({
  free,
  chosen,
  total,
  onChange,
}: Readonly<{
  free: readonly string[];
  chosen: readonly string[];
  total: number;
  onChange: (marked: ReadonlySet<string>) => void;
}>) {
  const { t } = useText();
  const isAll = chosen.length === free.length;
  return (
    <label className="qbs-everyone">
      <input
        type="checkbox"
        ref={(element) => {
          if (element) element.indeterminate = chosen.length > 0 && !isAll;
        }}
        checked={chosen.length > 0 && isAll}
        onChange={calling(onChange, new Set(isAll ? [] : free))}
      />
      <span>{t("group.chosen", { count: chosen.length, total })}</span>
    </label>
  );
}

const isComplete = ({ subject, body, isUnfinished = false }: GroupWritten) =>
  subject.trim() !== "" && !isEmptyDocument(body) && !isUnfinished;

const toggled = (marked: ReadonlySet<string>, id: string): ReadonlySet<string> =>
  new Set(marked.has(id) ? [...marked].filter((other) => other !== id) : [...marked, id]);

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

function GroupMessage({
  cause,
  written,
  onChange,
  children,
}: Readonly<{
  cause: CauseDetail;
  written: GroupWritten;
  onChange: (written: GroupWritten) => void;
  children: ReactNode;
}>) {
  const { i18n, t } = useText();
  const [version, setVersion] = useState(0);
  const notice = useOptions().channels.find(({ id }) => id === written.channel)?.notice;
  return (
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
            onChange(startFrom(written.channel, reply));
            setVersion(version + 1);
          }}
        />
      </header>
      {notice && <p className="qbs-composer-notice">{i18n.text(notice)}</p>}
      <Sheet
        written={written}
        version={version}
        values={null}
        onChange={(change, isUnfinished = written.isUnfinished ?? false) => {
          onChange({ ...written, ...change, isUnfinished });
        }}
      />
      <BoxFooter icon={Lock} text={t("group.private")}>
        {children}
      </BoxFooter>
    </div>
  );
}

const groupParts = ["people", "reply", "preview"] as const;
type Part = (typeof groupParts)[number];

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
  const { t } = useText();
  const { channels } = useOptions();
  const { outbox } = useSupport();
  const { send, test, isBusy } = useCaseOperations();
  const go = useGo();
  const channel = channels.find(({ group, format }) => group && format === "email");
  const [written, setWritten] = useState<GroupWritten>(() =>
    startFrom(channel?.id ?? "", cause.replies[0]),
  );
  const [marked, setMarked] = useState<ReadonlySet<string>>(
    () => new Set(cards.filter((card) => card.status === status).map(({ id }) => id)),
  );
  const [panel, setPanel] = useState<Part>("people");
  const [part, setPart] = useState<Part>("people");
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
  const { channel: id, subject, body, reply } = delivery?.message ?? written;
  const message = { channel: id, subject, body, reply };
  const pages = delivery ? ids : ids.filter((id) => marked.has(id));
  const sample = pages[shown % Math.max(1, pages.length)];
  const { preview, isBroken } = usePreview(
    channel && ids.length > 0
      ? { ...message, incidents: ids, ...(sample ? { sample } : {}) }
      : null,
    people.map(({ updatedAt }) => updatedAt).join(),
  );
  const excluded = new Map(preview?.excluded.map((entry) => [entry.id, entry]));
  const free = ids.filter((id) => !isOut(excluded.get(id)));
  const chosen = free.filter((id) => marked.has(id));
  const recipients = (preview?.recipients ?? []).filter(({ id }) => marked.has(id));
  const isReady = !isBusy && recipients.length > 0 && isComplete(written);

  /** To these people. When it is sent again, the others keep what happened with them. */
  const deliver = (incidents: readonly string[]) => {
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
        const others = result?.people.filter(({ incident }) => !incidents.includes(incident));
        return { ...sent, people: [...(others ?? []), ...sent.people] };
      },
    );
  };
  const again = (result?.people ?? [])
    .filter(({ state }) => state === "failed" || state === "left_out")
    .map(({ incident }) => incident)
    .filter((id) => preview?.recipients.some((person) => person.id === id));

  const step = (by: 1 | -1) => calling(setShown, (shown + by + pages.length) % pages.length);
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
    <ActionButton look="primary" disabled={!isReady} onClick={calling(setConfirming, true)}>
      {t("group.sendTo", { count: preview ? recipients.length : chosen.length })}
    </ActionButton>
  );
  const view = part === "preview" ? part : panel;
  const parts = groupParts.map((id) => ({ id, label: t(`group.part.${id}`) }));
  return (
    <>
      <header className="qbs-page-head">
        <Crumbs path={[["", t("board.title")]]} here={t("group.crumb")} />
        <GroupTitle cause={cause} people={people} />
        <Tabs
          className="qbs-tabs qbs-phone-tabs"
          label={t("case.parts")}
          options={parts}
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
                onUndo={calling(outbox.undo, key)}
                onRetry={calling(deliver, again)}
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
            <GroupMessage cause={cause} written={written} onChange={setWritten}>
              <ActionButton
                look="ghost"
                disabled={!isReady}
                onClick={() => void test(chosen[0] ?? "", message)}
              >
                {t("composer.test")}
              </ActionButton>
              {sendButton}
            </GroupMessage>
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
                options={parts.filter(({ id }) => id !== "reply")}
                value={panel}
                onChange={setPanel}
              />
            )}
          </div>
          {view === "people" || delivery ? (
            <div className="qbs-facts qbs-group-people">
              {!delivery && (
                <Everyone free={free} chosen={chosen} total={people.length} onChange={setMarked} />
              )}
              <ul>
                {people.map((card) => {
                  const { id } = card;
                  return (
                    <Person
                      key={id}
                      card={card}
                      state={delivery ? stateOf(t, delivery, id) : null}
                      exclusion={excluded.get(id)}
                      isMarked={marked.has(id)}
                      isRead={id === sample}
                      onSelect={() => {
                        if (delivery) setShown(pages.indexOf(id));
                        else setMarked(toggled(marked, id));
                      }}
                      onFix={setFixing}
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
            excluded: preview.excluded.filter((one) => isOut(one) || marked.has(one.id)),
          }}
          onClose={calling(setConfirming, false)}
          onSend={calling(
            deliver,
            recipients.map(({ id }) => id),
          )}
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
