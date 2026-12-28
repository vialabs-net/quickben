"use client";

/** A message while it is written, for the composer and the preview next to it. */
import {
  fillKnown,
  isEmptyDocument,
  textToDocument,
  variablesOf,
} from "@quickben/plugin-templates/email";
import { useEffect, useRef, useState } from "react";

import { paths, request } from "./api";
import { isSystem } from "./board";
import { useOptions, useSupport } from "./context";

import type { IncidentDetail, SavedReplyInfo, SupportOptionsData } from "../schemas";
import type { MessageDocument, VariableValues } from "@quickben/plugin-templates/email";

export const NOTE = "note";
const SAVE_AFTER = 700;

export interface Written {
  readonly channel: string;
  readonly subject: string;
  readonly body: MessageDocument;
  readonly reply: string | null;
}

export const BLANK: MessageDocument = { type: "doc", content: [{ type: "paragraph" }] };

/** With `values`, the subject is ready for one person. The body shows them in place. */
export const startFrom = (
  channel: string,
  reply?: SavedReplyInfo,
  values: VariableValues = {},
): Written => ({
  channel,
  subject: fillKnown(reply?.subject ?? "", values),
  body: reply?.body ?? BLANK,
  reply: reply?.id ?? null,
});

/** Labels of the variables the message uses and the person does not have. */
export function useMissing({ subject, body }: Written, values: VariableValues | null) {
  const { variables } = useOptions();
  if (!values) return [];
  return variablesOf(subject, body)
    .filter((name) => values[name] === undefined)
    .map((name) => variables.find(({ key }) => key === name)?.label ?? name);
}

export function useChannels({ process }: IncidentDetail) {
  const { channels, processes } = useOptions();
  return isSystem(processes, process) ? [] : channels;
}

export const isAnswered = ({ events }: Pick<IncidentDetail, "events">): boolean =>
  events.some(({ type }) => type === "sent");

const MAX_SUBJECT = 200;

/** The subject to answer the last email of a case. Empty when it has none. */
export function answerSubject({ events }: Pick<IncidentDetail, "events">): string {
  const last = events
    .filter(({ type, data }) => ["sent", "received"].includes(type) && data.automatic !== true)
    .map(({ data: { subject } }) => (typeof subject === "string" ? subject : ""))
    .map((subject) => subject.replace(/^\s*(?:re\s*:\s*)*/i, "").trim())
    .findLast((subject) => subject !== "");
  return last ? `Re: ${last}`.slice(0, MAX_SUBJECT).trim() : "";
}

/** Whether two messages say the same. The database changes the order of the keys. */
function isSame(a: Written, b: Written): boolean {
  const [one, other] = [a, b].map((message) =>
    JSON.stringify(message, (_key, value: unknown) =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).toSorted(([x], [y]) => x.localeCompare(y)))
        : value,
    ),
  );
  return one === other;
}

/** What is proposed to write through a channel. Suggested replies are emails, for the first one. */
export function propose(
  incident: IncidentDetail,
  channel?: SupportOptionsData["channels"][number],
): Written {
  const isFirst =
    channel?.format === "email" && incident.status !== "resolved" && !isAnswered(incident);
  const reply = isFirst ? incident.cause.replies[0] : undefined;
  return startFrom(channel?.id ?? NOTE, reply, incident.variables);
}

function firstMessage(incident: IncidentDetail, channels: SupportOptionsData["channels"]): Written {
  const { draft, origin, status, events } = incident;
  if (draft) {
    const { channel, subject, body, reply } = draft;
    return { channel, subject, body, reply };
  }
  const hasReader =
    incident.person.href !== null || incident.channels.some(({ address }) => address !== null);
  if (!hasReader) return startFrom(NOTE);
  // The one the person wrote through last, while it can be used.
  const last = events.findLast(({ type, data }) => type === "received" && data.automatic !== true);
  const own = channels.find(
    ({ id }) =>
      id === (last?.data.channel ?? origin) &&
      status !== "resolved" &&
      incident.channels.some((state) => state.id === id && state.reason === null),
  );
  return propose(incident, own ?? channels[0]);
}

export type Saved = "untouched" | "saving" | "failed" | Date;

/** The message of a case, saved as a draft of the user while they write. */
export function useMessage(incident: IncidentDetail) {
  const { api, outbox } = useSupport();
  const { variables } = useOptions();
  const senders = variables.filter(({ sender }) => sender).map(({ key }) => key);
  const channels = useChannels(incident);
  const path = `${paths.incident(incident.id)}/draft`;
  const proposed = answerSubject(incident);
  /** With the proposed subject, when it is an email without one. */
  const complete = (message: Written): Written => {
    const isEmail = channels.some(({ id, format }) => id === message.channel && format === "email");
    return isEmail && message.subject === "" ? { ...message, subject: proposed } : message;
  };
  /** A proposed subject alone is not a draft: nobody wrote it. */
  const isBlank = ({ subject, body }: Written) =>
    ["", proposed].includes(subject.trim()) && isEmptyDocument(body);
  /** Nor is the suggested reply: another cause has another one, and the draft would hide it. */
  const isUnwritten = (message: Written) => {
    const channel = channels.find(({ id }) => id === message.channel);
    return isBlank(message) || isSame(message, complete(propose(incident, channel)));
  };
  const [written, setWritten] = useState(() => complete(firstMessage(incident, channels)));
  /** The cause of the suggested reply. */
  const [cause, setCause] = useState(incident.cause.id);
  /** Changes when the editor has to start again with other content. */
  const [version, setVersion] = useState(0);
  const [isUnfinished, setUnfinished] = useState(false);
  const [requests, setRequests] = useState<readonly string[]>([]);
  /** The person is correcting the one that did not arrive. */
  const [isRewriting, setRewriting] = useState(false);
  const [saved, setSaved] = useState<Saved>(
    incident.draft ? new Date(incident.draft.savedAt) : "untouched",
  );
  /** Someone wrote it. Otherwise it is only what was proposed. */
  const [isOwn, setOwn] = useState(incident.draft !== null);
  /** The last save. The answer to an older one says nothing about the message of now. */
  const turn = useRef(0);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);

  const cancel = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  };
  const save = (message: Written) => {
    cancel();
    const isNew = isUnwritten(message);
    turn.current += 1;
    const own = turn.current;
    const finish = (state: Saved) => {
      if (own === turn.current) setSaved(state);
    };
    setOwn(!isNew);
    setSaved("saving");
    const send = () => {
      pending.current = null;
      const work = isNew ? request(api, "DELETE", path) : request(api, "PUT", path, message);
      work.then(
        () => {
          finish(isNew ? "untouched" : new Date());
        },
        () => {
          finish("failed");
        },
      );
    };
    pending.current = { timer: setTimeout(send, SAVE_AFTER), save: send };
  };
  const flush = () => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current.save();
  };
  useEffect(() => flush, []);

  const change = (next: Partial<Written>, unfinished = isUnfinished) => {
    const message = { ...written, ...next };
    setWritten(message);
    setUnfinished(unfinished);
    save(message);
  };
  const replace = (next: Written, { keep = false }: { readonly keep?: boolean } = {}) => {
    const message = complete(next);
    setWritten(message);
    setUnfinished(false);
    setRequests([]);
    setVersion((current) => current + 1);
    if (keep) save(message);
  };
  const clear = () => {
    cancel();
    turn.current += 1;
    setOwn(false);
    setSaved("untouched");
    replace(startFrom(written.channel));
  };
  if (cause !== incident.cause.id) {
    setCause(incident.cause.id);
    const channel = channels.find(({ id }) => id === written.channel);
    if (!isOwn) replace(propose(incident, channel));
  }
  /** Add a question to the message, before the signature. */
  const ask = (datum: string, question: string, channel = written.channel) => {
    const { content } = written.body;
    const added = textToDocument(question).content;
    const signature = content.findLastIndex((block) =>
      variablesOf("", { type: "doc", content: [block] }).some((name) => senders.includes(name)),
    );
    const at = signature === -1 ? content.length : signature;
    const body: MessageDocument = {
      type: "doc",
      content: isEmptyDocument(written.body)
        ? added
        : [...content.slice(0, at), ...added, ...content.slice(at)],
    };
    const message = complete({ ...written, channel, body });
    setRequests([...new Set([...requests, datum])]);
    setWritten(message);
    setVersion((current) => current + 1);
    save(message);
  };
  /** Show what happened with the last message in place of the editor. */
  const hasOutcome =
    outbox.deliveries[incident.id] !== undefined ||
    (!isRewriting && incident.failed?.channel === written.channel);
  return {
    hasOutcome,
    setRewriting,
    written,
    isBlank: isBlank(written),
    version,
    isUnfinished,
    requests,
    saved,
    isOwn,
    change,
    replace,
    clear,
    ask,
    cancel,
    flush,
  };
}

export type MessageState = ReturnType<typeof useMessage>;
