"use client";

import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Cloud,
  Command,
  CornerDownLeft,
  File,
  Lock,
  Mail,
  MailX,
  Maximize2,
  MessageCircle,
  MessageCircleOff,
  MessageSquareText,
  Minimize2,
  Send,
  type LucideIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { documentToText, fillKnown, isEmptyDocument, textToDocument } from "../message";

import { paths, useCauses } from "./api";
import { ReviewMenu } from "./case-menus";
import { useOptions, useSupport, useText } from "./context";
import { channelName, clock, firstName, moment, personName } from "./format";
import { line } from "./icons";
import { Menu, MenuChoice, MenuItem } from "./menu";
import { BLANK, isBlank, NOTE, propose, startFrom, useChannels, useMissing } from "./message";
import { useCaseOperations } from "./operations";
import { ActionButton, IconButton } from "./parts";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { IncidentDetail, SavedReplyInfo } from "../schemas";
import type { MessageState, Written } from "./message";
import type { ReactNode } from "react";

const MessageEditor = lazy(() => import("./message-editor"));

export interface SheetProps {
  readonly written: Pick<Written, "subject" | "body">;
  /** Changes to start again with other content. */
  readonly version: number | string;
  readonly values: VariableValues | null;
  readonly replies?: readonly SavedReplyInfo[];
  readonly onReply?: (reply: SavedReplyInfo) => void;
  readonly onChange: (
    change: { subject?: string; body?: MessageDocument },
    unfinished?: boolean,
  ) => void;
  readonly onSend?: () => void;
}

const nothing: readonly SavedReplyInfo[] = [];

/** The subject and the body of an email. */
export function Sheet({
  written,
  version,
  values,
  replies = nothing,
  onReply = () => undefined,
  onChange,
  onSend,
}: SheetProps) {
  const { t } = useText();
  return (
    <>
      <label className="qbs-line">
        <span>{t("composer.subject")}</span>
        <input
          maxLength={200}
          value={written.subject}
          placeholder={t("composer.subjectHint")}
          onChange={(event) => {
            onChange({ subject: event.currentTarget.value });
          }}
        />
      </label>
      <div className="qbs-page">
        <Suspense fallback={<span className="qbs-bone qbs-bone-text" aria-busy="true" />}>
          <MessageEditor
            key={version}
            initial={written.body}
            values={values}
            label={t("composer.body")}
            replies={replies}
            onReply={onReply}
            onChange={(body, unfinished) => {
              onChange({ body }, unfinished);
            }}
            onSend={onSend}
          />
        </Suspense>
      </div>
    </>
  );
}

const MAX_OTHERS = 8;

/** The saved replies: the ones of the cause first, then the ones of the rest of the process. */
export function ReplyMenu({
  process,
  cause,
  replies,
  value,
  onSelect,
}: Readonly<{
  process: string;
  cause: string;
  replies: readonly SavedReplyInfo[];
  value: string | null;
  onSelect: (reply?: SavedReplyInfo) => void;
}>) {
  const { t } = useText();
  const causes = useCauses().data?.causes ?? [];
  const others = causes
    .filter((entry) => entry.process === process && entry.id !== cause)
    .toSorted((a, b) => b.counts.recent - a.counts.recent)
    .flatMap((entry) => entry.replies.map((reply) => ({ reply, title: entry.title })))
    .slice(0, MAX_OTHERS);
  const current = [...replies, ...others.map(({ reply }) => reply)].find(({ id }) => id === value);
  return (
    <Menu
      label={t("composer.replies")}
      className="qbs-tool"
      align="end"
      panelClassName="qbs-reply-menu"
      title={t("composer.replies")}
      button={
        <>
          <MessageSquareText {...line(15)} />
          <span className="qbs-cut">{current?.name ?? t("composer.replies")}</span>
          <ChevronDown {...line(13)} />
        </>
      }
    >
      {(close) => {
        const choose = (reply?: SavedReplyInfo) => {
          close();
          onSelect(reply);
        };
        return (
          <>
            {replies.length > 0 && <h3>{t("composer.ofCause")}</h3>}
            {replies.map((reply) => (
              <MenuChoice
                key={reply.id}
                title={reply.name}
                note={reply.subject}
                checked={reply.id === value}
                onSelect={() => {
                  choose(reply);
                }}
              />
            ))}
            {others.length > 0 && <h3>{t("composer.ofOthers")}</h3>}
            {others.map(({ reply, title }) => (
              <MenuChoice
                key={reply.id}
                title={reply.name}
                note={title}
                checked={reply.id === value}
                onSelect={() => {
                  choose(reply);
                }}
              />
            ))}
            <hr />
            <MenuItem
              icon={<File {...line(15)} />}
              onSelect={() => {
                choose();
              }}
            >
              {t("composer.blank")}
            </MenuItem>
          </>
        );
      }}
    </Menu>
  );
}

export function Outcome({
  icon: Icon,
  tone = null,
  title,
  text,
  children,
}: Readonly<{
  icon: LucideIcon;
  tone?: "bad" | null;
  title: string;
  text?: string;
  children?: ReactNode;
}>) {
  return (
    <div className="qbs-outcome-row" data-tone={tone ?? undefined} role="status">
      <Icon {...line(21)} />
      <div>
        <b>{title}</b>
        {text && <p>{text}</p>}
      </div>
      <span className="qbs-end" />
      {children}
    </div>
  );
}

function SendKeys() {
  return (
    <kbd aria-hidden="true">
      <Command {...line(10)} />
      <CornerDownLeft {...line(11)} />
    </kbd>
  );
}

/** A box of plain text. It keeps what is typed: a message has no spaces at the end. */
function PlainBox({
  initial,
  values = {},
  label,
  placeholder,
  onChange,
  onSend,
}: Readonly<{
  initial: MessageDocument;
  /** Shown in place of the variables. */
  values?: VariableValues;
  label: string;
  placeholder: string;
  onChange: (body: MessageDocument) => void;
  onSend: () => void;
}>) {
  const [text, setText] = useState(() => fillKnown(documentToText(initial), values));
  return (
    <textarea
      className="qbs-plain"
      rows={3}
      maxLength={5000}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        onSend();
      }}
      onChange={(event) => {
        const { value } = event.currentTarget;
        setText(value);
        onChange(value.trim() === "" ? BLANK : textToDocument(value));
      }}
    />
  );
}

interface Shared {
  readonly incident: IncidentDetail;
  readonly message: MessageState;
  /** Correct the address of the person. */
  readonly onContact: () => void;
}

/** What happened with the last message, in place of the box. */
function LastMessage({
  incident,
  message,
  onContact,
  onNext,
}: Shared & Readonly<{ onNext: (() => void) | null }>) {
  const { i18n, t } = useText();
  const { channels } = useOptions();
  const { deliveries, undo, drop } = useSupport().outbox;
  const delivery = deliveries[incident.id];
  const { failed, id, status } = incident;
  const person = firstName(incident.name) || personName(incident);
  if (delivery && !delivery.result) {
    return (
      <Outcome icon={Send} title={t("outbox.leaving")} text={t("outbox.canUndo")}>
        {!delivery.isSending && (
          <ActionButton
            onClick={() => {
              undo(id);
            }}
          >
            {t("action.undo")}
          </ActionButton>
        )}
      </Outcome>
    );
  }
  if (delivery) {
    const review = incident.deadlines.find(({ kind }) => kind === "review")?.dueAt;
    const text = review
      ? t("composer.comesBack", { when: moment(i18n, review, new Date()) })
      : t("composer.waits");
    return (
      <Outcome
        icon={CircleCheck}
        title={t("composer.sent", { person })}
        text={status === "resolved" ? t("composer.closed") : text}
      >
        {review && <ReviewMenu incident={incident} />}
        <ActionButton
          onClick={() => {
            drop(id);
            message.clear();
          }}
        >
          {t("composer.another")}
        </ActionButton>
        {onNext && (
          <ActionButton look="primary" icon={ArrowRight} onClick={onNext}>
            {t("case.next")}
          </ActionButton>
        )}
      </Outcome>
    );
  }
  const channel = channels.find((entry) => entry.id === failed?.channel);
  if (!failed || !channel) return null;
  const { subject, body, reply } = failed;
  const isEmail = channel.format === "email";
  return (
    <Outcome
      icon={MailX}
      tone="bad"
      title={t("composer.failed", { channel: i18n.text(channel.label) })}
      text={[failed.error, isEmail && t("composer.failedHint")].filter(Boolean).join(" ")}
    >
      <ActionButton
        look="ghost"
        onClick={() => {
          message.setRewriting(true);
          message.replace({ channel: channel.id, subject, body, reply }, { keep: true });
        }}
      >
        {t("composer.edit")}
      </ActionButton>
      {isEmail && (
        <ActionButton look="primary" onClick={onContact}>
          {t("contact.correct")}
        </ActionButton>
      )}
    </Outcome>
  );
}

function NoteBox({ incident, message }: Pick<Shared, "incident" | "message">) {
  const { t } = useText();
  const { act, send, isBusy } = useCaseOperations();
  const { body } = message.written;
  const isDisabled = isBusy || isEmptyDocument(body);
  const save = async () => {
    if (isDisabled) return;
    message.cancel();
    const isDone = await act(() =>
      send("POST", `${paths.incident(incident.id)}/notes`, { body: documentToText(body).trim() }),
    );
    if (isDone) message.clear();
  };
  return (
    <>
      <PlainBox
        key={message.version}
        initial={body}
        label={t("composer.note")}
        placeholder={t("composer.noteHint")}
        onChange={(next) => {
          message.change({ body: next });
        }}
        onSend={() => void save()}
      />
      <footer>
        <span className="qbs-state">
          <Lock {...line(13)} />
          <span>{t("composer.notePrivate")}</span>
        </span>
        <span className="qbs-end" />
        <ActionButton look="primary" disabled={isDisabled} onClick={() => void save()}>
          {t("composer.saveNote")}
        </ActionButton>
      </footer>
    </>
  );
}

/** The message to the person, by email or by a channel of plain text. */
function MessageBox({
  incident,
  message,
  onContact,
  onReply,
}: Shared & Readonly<{ onReply: (reply: SavedReplyInfo) => void }>) {
  const { i18n, t } = useText();
  const { channels, user, data } = useOptions();
  const { assign, deliver, test, isBusy } = useCaseOperations();
  const { written, version, requests, saved } = message;
  const { variables, status, cause } = incident;
  const channel = channels.find(({ id }) => id === written.channel);
  const state = incident.channels.find(({ id }) => id === written.channel);
  const isEmail = channel?.format === "email";
  const missing = useMissing(isEmail ? written : { ...written, subject: "" }, variables);
  if (!channel) return null;

  if (!isEmail && !state?.address) {
    const email = channels.find(({ format }) => format === "email");
    const question = data.find(({ key }) => key === "phone")?.ask;
    const canAsk = email && question && !incident.phone;
    return (
      <Outcome
        icon={MessageCircleOff}
        title={canAsk ? t("composer.noPhone") : i18n.text(state?.reason)}
        {...(canAsk ? { text: t("composer.askPhone", { channel: i18n.text(channel.label) }) } : {})}
      >
        {canAsk && (
          <ActionButton
            onClick={() => {
              message.ask("phone", i18n.text(question), email.id);
            }}
          >
            {t("composer.askByEmail")}
          </ActionButton>
        )}
      </Outcome>
    );
  }

  const isBlankBody = isEmptyDocument(written.body);
  const problem = (() => {
    if (!state?.address) return t("composer.needsEmail");
    if (missing.length > 0) {
      return t("composer.missing", { names: i18n.list(missing.map((label) => i18n.text(label))) });
    }
    if (message.isUnfinished) return t("composer.unfinished");
    if (isBlankBody) return t("composer.empty");
    return isEmail && written.subject.trim() === "" ? t("composer.needsSubject") : null;
  })();
  const outgoing = {
    channel: channel.id,
    ...(isEmail ? { subject: written.subject } : {}),
    body: written.body,
    ...(requests.length > 0 ? { requests } : {}),
    ...(written.reply ? { reply: written.reply } : {}),
  };
  const submit = () => {
    if (problem !== null) return;
    message.flush();
    message.setRewriting(false);
    deliver(incident.id, outgoing);
  };
  const progress = (): { icon: LucideIcon; text: string; tone?: "bad" } => {
    if (problem !== null && !isBlankBody) {
      const tone = missing.length > 0 && { tone: "bad" as const };
      return { icon: CircleAlert, text: problem, ...tone };
    }
    if (saved === "failed") return { icon: CircleAlert, text: t("composer.notSaved"), tone: "bad" };
    if (saved === "saving") return { icon: Cloud, text: t("composer.saving") };
    if (status === "resolved") return { icon: CircleAlert, text: t("composer.reopens") };
    if (saved instanceof Date) {
      return { icon: Cloud, text: t("composer.saved", { time: clock(i18n, saved) }) };
    }
    return written.reply === null
      ? { icon: File, text: t("composer.new") }
      : { icon: MessageSquareText, text: t("composer.suggested") };
  };
  const { icon: Mark, text, tone } = progress();
  const { assignee } = incident;
  return (
    <>
      {assignee && assignee.id !== user.id && status !== "resolved" && (
        <p className="qbs-composer-notice">
          <span>{t("composer.theirs", { name: assignee.name ?? t("assignee.none") })}</span>
          <button
            type="button"
            className="qbs-link"
            disabled={isBusy}
            onClick={() => void assign(incident, user.id)}
          >
            {t("composer.take")}
          </button>
        </p>
      )}
      {isEmail && (
        <div className="qbs-line">
          <span>{t("composer.to")}</span>
          {state?.address ? (
            <span className="qbs-cut">
              {incident.name && <b>{incident.name}</b>} {state.address}
            </span>
          ) : (
            <button type="button" className="qbs-link" onClick={onContact}>
              {t("contact.add")}
            </button>
          )}
        </div>
      )}
      {isEmail ? (
        <Sheet
          written={written}
          version={version}
          values={variables}
          replies={cause.replies}
          onReply={onReply}
          onChange={message.change}
          onSend={submit}
        />
      ) : (
        <PlainBox
          key={version}
          initial={written.body}
          values={variables}
          label={i18n.text(channel.label)}
          placeholder={t("composer.messageHint")}
          onChange={(body) => {
            message.change({ body });
          }}
          onSend={submit}
        />
      )}
      <footer>
        <span className="qbs-state" data-tone={tone} title={text}>
          <Mark {...line(14)} />
          <span>{text}</span>
        </span>
        <span className="qbs-end" />
        {isEmail && user.email && (
          <ActionButton
            look="ghost"
            disabled={isBusy || isBlankBody}
            onClick={() => void test(incident.id, outgoing)}
          >
            {t("composer.test")}
          </ActionButton>
        )}
        <button
          type="button"
          className="qbs-btn qbs-primary"
          disabled={problem !== null}
          title={problem ?? undefined}
          onClick={submit}
        >
          <span>{t("composer.send", { channel: channelName(i18n, channel) })}</span>
          <SendKeys />
        </button>
      </footer>
    </>
  );
}

export interface ComposerProps extends Shared {
  readonly isWide: boolean;
  readonly onWide: (wide: boolean) => void;
  /** Open the next case of the list, when there is one. */
  readonly onNext: (() => void) | null;
}

const icons = { email: Mail, text: MessageCircle };

/** Write to the person, or leave a note for the team. */
export function Composer({ incident, message, isWide, onWide, onContact, onNext }: ComposerProps) {
  const { i18n, t } = useText();
  const { notify } = useSupport();
  const channels = useChannels(incident);
  const { written, hasOutcome } = message;
  const channel = channels.find(({ id }) => id === written.channel);
  const isNote = written.channel === NOTE;
  const tabs = [
    ...channels.map(({ id, label, format }) => ({
      id,
      label: i18n.text(label),
      icon: icons[format],
    })),
    { id: NOTE, label: t("composer.note"), icon: Lock },
  ];
  const startOver = (reply?: SavedReplyInfo) => {
    const before = written;
    const isLost = message.saved !== "untouched" && !isBlank(before);
    message.replace(startFrom(written.channel, reply, incident.variables), { keep: true });
    if (!isLost) return;
    notify({
      text: t("notice.replaced"),
      undo: () => {
        message.replace(before, { keep: true });
      },
    });
  };
  return (
    <div className="qbs-composer" data-channel={channel?.format ?? "text"}>
      <header>
        <div className="qbs-tabs" role="tablist" aria-label={t("composer.channel")}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === written.channel}
              onClick={() => {
                if (id === written.channel) return;
                const isMine = message.saved !== "untouched" && !isBlank(written);
                const next = channels.find((entry) => entry.id === id);
                message.replace(isMine ? { ...written, channel: id } : propose(incident, next), {
                  keep: isMine,
                });
              }}
            >
              <Icon {...line(15)} />
              {label}
            </button>
          ))}
        </div>
        <span className="qbs-end" />
        {channel?.format === "email" && !hasOutcome && (
          <>
            <ReplyMenu
              process={incident.process}
              cause={incident.cause.id}
              replies={incident.cause.replies}
              value={written.reply}
              onSelect={startOver}
            />
            <IconButton
              icon={isWide ? Minimize2 : Maximize2}
              label={t(isWide ? "composer.narrow" : "composer.wide")}
              onClick={() => {
                onWide(!isWide);
              }}
            />
          </>
        )}
      </header>
      {channel?.notice && <p className="qbs-composer-notice">{i18n.text(channel.notice)}</p>}
      {isNote && <NoteBox incident={incident} message={message} />}
      {!isNote && hasOutcome && (
        <LastMessage incident={incident} message={message} onContact={onContact} onNext={onNext} />
      )}
      {!isNote && !hasOutcome && (
        <MessageBox
          incident={incident}
          message={message}
          onContact={onContact}
          onReply={startOver}
        />
      )}
    </div>
  );
}
