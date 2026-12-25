"use client";

import {
  ArrowRight,
  Ban,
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
  MessageSquareText,
  Minimize2,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { documentToText, fillKnown, isEmptyDocument, textToDocument } from "../message";

import { paths, useCauses } from "./api";
import { useOptions, useSupport, useText } from "./context";
import { clock, firstName, moment } from "./format";
import { line } from "./icons";
import { Menu, MenuChoice, MenuItem } from "./menu";
import { BLANK, isBlank, NOTE, startFrom, useMissing } from "./message";
import { useCaseOperations } from "./operations";
import { ActionButton, IconButton } from "./parts";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { IncidentDetail, SavedReplyInfo } from "../schemas";
import type { MessageState, Written } from "./message";
import type { MessageEditorHandle } from "./message-editor";
import type { ReactNode, Ref } from "react";

const MessageEditor = lazy(() => import("./message-editor"));

export interface SheetProps {
  readonly written: Pick<Written, "subject" | "body">;
  /** Changes to start again with other content. */
  readonly version: number | string;
  readonly values: VariableValues | null;
  readonly editor?: Ref<MessageEditorHandle>;
  readonly onChange: (
    change: { subject?: string; body?: MessageDocument },
    unfinished?: boolean,
  ) => void;
  readonly onSend?: () => void;
}

/** The subject and the body of an email, on one sheet. */
export function Sheet({ written, version, values, editor, onChange, onSend }: SheetProps) {
  const { t } = useText();
  return (
    <div className="qbs-page">
      <div className="qbs-page-in">
        <textarea
          className="qbs-subject"
          rows={1}
          maxLength={200}
          value={written.subject}
          placeholder={t("composer.subject")}
          aria-label={t("composer.subject")}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          onChange={(event) => {
            onChange({ subject: event.currentTarget.value.replaceAll("\n", " ") });
          }}
        />
        <Suspense fallback={<span className="qbs-bone qbs-bone-text" aria-busy="true" />}>
          <MessageEditor
            key={version}
            {...(editor ? { ref: editor } : {})}
            initial={written.body}
            values={values}
            label={t("composer.body")}
            onChange={(body, unfinished) => {
              onChange({ body }, unfinished);
            }}
            {...(onSend ? { onSend } : {})}
          />
        </Suspense>
      </div>
    </div>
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

function Outcome({
  bad = false,
  title,
  text,
  children,
}: Readonly<{ bad?: boolean; title: string; text: string; children?: ReactNode }>) {
  const Icon = bad ? MailX : CircleCheck;
  return (
    <div className="qbs-outcome-row" data-tone={bad ? "bad" : undefined} role="status">
      <Icon {...line(21)} />
      <div>
        <b>{title}</b>
        <p>{text}</p>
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

export interface ComposerProps {
  readonly incident: IncidentDetail;
  readonly message: MessageState;
  readonly editor: Ref<MessageEditorHandle>;
  readonly isWide: boolean;
  readonly onWide: (wide: boolean) => void;
  /** Correct the address of the person. */
  readonly onContact: () => void;
  /** Open the next case of the list, when there is one. */
  readonly onNext: (() => void) | null;
}

/** Write to the person, or leave a note for the team. */
export function Composer({
  incident,
  message,
  editor,
  isWide,
  onWide,
  onContact,
  onNext,
}: ComposerProps) {
  const { i18n, t } = useText();
  const { channels, user } = useOptions();
  const { notify } = useSupport();
  const { run, send, isBusy } = useCaseOperations();
  const { written, version, isUnfinished, requests, saved, sentTo } = message;
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [isRewriting, setRewriting] = useState(false);
  const path = paths.incident(incident.id);
  const isClosed = incident.status === "resolved";
  const channel = channels.find(({ id }) => id === written.channel);
  const state = incident.channels.find(({ id }) => id === written.channel);
  const isEmail = channel?.format === "email";
  const missing = useMissing(isEmail ? written : { ...written, subject: "" }, incident.variables);
  const person = firstName(incident.name) || t("case.thisPerson");
  const failed = !isRewriting && incident.failed?.channel === written.channel && incident.failed;

  const reply = {
    channel: written.channel,
    ...(isEmail ? { subject: written.subject } : {}),
    body: written.body,
    ...(requests.length > 0 ? { requests } : {}),
    ...(written.reply ? { reply: written.reply } : {}),
  };
  const problem = (() => {
    if (!state?.address) return i18n.text(state?.reason) || t("error.no_recipient");
    if (missing.length > 0) {
      return t("composer.missing", { names: i18n.list(missing.map((label) => i18n.text(label))) });
    }
    if (isUnfinished) return t("composer.unfinished");
    if (isEmptyDocument(written.body)) return t("composer.empty");
    return isEmail && written.subject.trim() === "" ? t("composer.needsSubject") : null;
  })();

  const submit = async () => {
    if (problem !== null || isBusy) return;
    message.cancel();
    const result = await run(() =>
      send<{ state: string; error: string | null }>("POST", `${path}/replies`, {
        ...reply,
        requestKey,
      }),
    );
    if (!result) return;
    setRequestKey(crypto.randomUUID());
    const isSent = result.state === "sent";
    if (!isSent && result.state !== "failed") notify({ text: t("notice.unknown"), tone: "bad" });
    setRewriting(false);
    message.finish(isSent ? (state?.address ?? "") : null);
  };
  const test = async () => {
    const result = await run(() =>
      send<{ to: string; error: string | null }>("POST", "/support/replies/test", {
        ...reply,
        incident: incident.id,
      }),
    );
    if (!result) return;
    if (result.error === null) notify({ text: t("notice.tested", { address: result.to }) });
    else notify({ text: t("notice.testFailed", { error: result.error }), tone: "bad" });
  };
  const saveNote = async () => {
    if (isBusy || isEmptyDocument(written.body)) return;
    const body = documentToText(written.body).trim();
    const isDone = await run(async () => {
      message.cancel();
      await send("POST", `${path}/notes`, { body });
      return true;
    });
    if (isDone) message.finish();
  };
  const elect = (id: string) => {
    setRewriting(false);
    message.replace({ ...written, channel: id }, { keep: !isBlank(written) });
  };

  const status = () => {
    if (problem !== null && !isEmptyDocument(written.body)) {
      return { icon: CircleAlert, text: problem, tone: missing.length > 0 ? "bad" : undefined };
    }
    if (saved === "failed") return { icon: CircleAlert, text: t("composer.notSaved"), tone: "bad" };
    if (saved instanceof Date) {
      return { icon: Cloud, text: t("composer.saved", { time: clock(i18n, saved) }) };
    }
    const isSuggested = saved === "untouched" && written.reply !== null;
    return isSuggested ? { icon: MessageSquareText, text: t("composer.suggested") } : null;
  };
  const line_ = status();
  const StatusMark = line_?.icon;
  const icons = { email: Mail, text: MessageCircle };
  const tabs = [
    ...(isClosed
      ? []
      : channels.map(({ id, label, format }) => ({
          id,
          label: i18n.text(label),
          icon: icons[format],
        }))),
    { id: NOTE, label: t("composer.note"), icon: Lock },
  ];
  const sentText = () => {
    const at = incident.deadlines.find(({ kind }) => kind === "review")?.dueAt;
    return at
      ? t("composer.comesBack", { when: moment(i18n, at, new Date()) })
      : t("composer.waits");
  };

  return (
    <div className="qbs-composer" data-channel={isEmail ? "email" : "text"}>
      <header>
        <div className="qbs-tabs" role="tablist" aria-label={t("composer.channel")}>
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === written.channel}
              onClick={() => {
                if (id !== written.channel) elect(id);
              }}
            >
              <Icon {...line(15)} />
              {label}
            </button>
          ))}
        </div>
        <span className="qbs-end" />
        {isEmail && !failed && sentTo === null && (
          <>
            <ReplyMenu
              process={incident.process}
              cause={incident.cause.id}
              replies={incident.cause.replies}
              value={written.reply}
              onSelect={(chosen) => {
                message.replace(startFrom(written.channel, chosen, incident.variables), {
                  keep: true,
                });
              }}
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
      {written.channel === NOTE && (
        <>
          <PlainBox
            key={version}
            initial={written.body}
            label={t("composer.note")}
            placeholder={t("composer.noteHint")}
            onChange={(body) => {
              message.change({ body });
            }}
            onSend={() => void saveNote()}
          />
          <footer>
            <span className="qbs-state">
              <Lock {...line(13)} />
              <span>{t("composer.notePrivate")}</span>
            </span>
            <span className="qbs-end" />
            <ActionButton
              look="primary"
              disabled={isBusy || isEmptyDocument(written.body)}
              onClick={() => void saveNote()}
            >
              {t("composer.saveNote")}
            </ActionButton>
          </footer>
        </>
      )}
      {channel && failed && (
        <Outcome
          bad
          title={t("composer.failed", { channel: i18n.text(channel.label) })}
          text={failed.error ?? t("composer.failedHint")}
        >
          <ActionButton
            look="ghost"
            onClick={() => {
              setRewriting(true);
              const { subject, body, reply: base } = failed;
              message.replace({ channel: channel.id, subject, body, reply: base }, { keep: true });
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
      )}
      {channel && !failed && sentTo !== null && (
        <Outcome title={t("composer.sent", { address: incident.name ?? sentTo })} text={sentText()}>
          <ActionButton onClick={message.writeAnother}>{t("composer.another")}</ActionButton>
          {onNext && (
            <ActionButton look="primary" icon={ArrowRight} onClick={onNext}>
              {t("case.next")}
            </ActionButton>
          )}
        </Outcome>
      )}
      {channel && !failed && sentTo === null && (
        <>
          {isEmail && (
            <div className="qbs-to">
              <span>{t("composer.to")}</span>
              {state?.address ? (
                <>
                  {incident.name && <b>{incident.name}</b>}
                  <span className="qbs-cut">{state.address}</span>
                </>
              ) : (
                <button type="button" className="qbs-link" onClick={onContact}>
                  {t("contact.add")}
                </button>
              )}
            </div>
          )}
          {isEmail && (
            <Sheet
              written={written}
              version={`${incident.id}:${String(version)}`}
              values={incident.variables}
              editor={editor}
              onChange={message.change}
              onSend={() => void submit()}
            />
          )}
          {!isEmail && !state?.address && (
            <div className="qbs-outcome-row">
              <Ban {...line(20)} />
              <div>
                <b>{t("composer.cannot", { channel: i18n.text(channel.label) })}</b>
                <p>{i18n.text(state?.reason)}</p>
              </div>
            </div>
          )}
          {!isEmail && state?.address && (
            <PlainBox
              key={version}
              initial={written.body}
              values={incident.variables}
              label={i18n.text(channel.label)}
              placeholder={t("composer.messageHint", { person })}
              onChange={(body) => {
                message.change({ body });
              }}
              onSend={() => void submit()}
            />
          )}
          {(isEmail || state?.address) && (
            <footer>
              {line_ && StatusMark && (
                <span className="qbs-state" data-tone={line_.tone} title={line_.text}>
                  <StatusMark {...line(14)} />
                  <span>{line_.text}</span>
                </span>
              )}
              <span className="qbs-end" />
              {isEmail && user.email && (
                <ActionButton
                  look="ghost"
                  disabled={isBusy || isEmptyDocument(written.body)}
                  onClick={() => void test()}
                >
                  {t("composer.test")}
                </ActionButton>
              )}
              <button
                type="button"
                className="qbs-btn qbs-primary"
                disabled={isBusy || problem !== null}
                title={problem ?? undefined}
                onClick={() => void submit()}
              >
                <span>
                  {isEmail
                    ? t("composer.sendEmail")
                    : t("composer.send", { channel: i18n.text(channel.label) })}
                </span>
                <SendKeys />
              </button>
            </footer>
          )}
        </>
      )}
    </div>
  );
}
