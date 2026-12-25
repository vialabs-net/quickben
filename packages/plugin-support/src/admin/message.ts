"use client";

/** A message while it is written, for the composer and the preview next to it. */
import { useEffect, useRef, useState } from "react";

import { fillKnown, isEmptyDocument, textToDocument, variablesOf } from "../message";

import { paths, request } from "./api";
import { useOptions, useSupport } from "./context";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { IncidentDetail, SavedReplyInfo, SupportOptionsData } from "../schemas";

/** The tab of the composer for notes of the team. */
export const NOTE = "note";
const SAVE_AFTER = 700;

export interface Written {
  readonly channel: string;
  readonly subject: string;
  readonly body: MessageDocument;
  /** The saved reply it started from. */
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

export const isBlank = ({ subject, body }: Written): boolean =>
  subject.trim() === "" && isEmptyDocument(body);

/** Labels of the variables the message uses and the person does not have. */
export function useMissing({ subject, body }: Written, values: VariableValues | null) {
  const { variables } = useOptions();
  if (!values) return [];
  return variablesOf(subject, body)
    .filter((name) => values[name] === undefined)
    .map((name) => variables.find(({ key }) => key === name)?.label ?? name);
}

/** The channels to write to the person of a case. None when it is about the app. */
export function useChannels({ process }: IncidentDetail) {
  const { channels, processes } = useOptions();
  return processes.some(({ id, system }) => id === process && system) ? [] : channels;
}

/** Whether they already got a message. */
export const isAnswered = ({ events }: Pick<IncidentDetail, "events">): boolean =>
  events.some(({ type }) => type === "sent");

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
  const { draft, origin, status } = incident;
  if (draft) {
    const { channel, subject, body, reply } = draft;
    return { channel, subject, body, reply };
  }
  const hasReader =
    incident.person.href !== null || incident.channels.some(({ address }) => address !== null);
  if (!hasReader) return startFrom(NOTE);
  // The one the person wrote through, while it can be used.
  const own = channels.find(
    ({ id }) =>
      id === origin &&
      status !== "resolved" &&
      incident.channels.some((state) => state.id === id && state.reason === null),
  );
  return propose(incident, own ?? channels[0]);
}

export type Saved = "untouched" | "saving" | "failed" | Date;

/** The message of a case, saved as a draft of the user while they write. */
export function useMessage(incident: IncidentDetail) {
  const { api, outbox } = useSupport();
  const channels = useChannels(incident);
  const path = `${paths.incident(incident.id)}/draft`;
  const [written, setWritten] = useState(() => firstMessage(incident, channels));
  /** Changes when the editor has to start again with other content. */
  const [version, setVersion] = useState(0);
  const [isUnfinished, setUnfinished] = useState(false);
  const [requests, setRequests] = useState<readonly string[]>([]);
  /** The person is correcting the one that did not arrive. */
  const [isRewriting, setRewriting] = useState(false);
  const [saved, setSaved] = useState<Saved>(
    incident.draft ? new Date(incident.draft.savedAt) : "untouched",
  );
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);

  const cancel = () => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  };
  const save = (message: Written) => {
    cancel();
    setSaved("saving");
    const send = () => {
      pending.current = null;
      const work = isBlank(message)
        ? request(api, "DELETE", path)
        : request(api, "PUT", path, message);
      work.then(
        () => {
          setSaved(isBlank(message) ? "untouched" : new Date());
        },
        () => {
          setSaved("failed");
        },
      );
    };
    pending.current = { timer: setTimeout(send, SAVE_AFTER), save: send };
  };
  /** Save now what is still waiting. */
  const flush = () => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current.save();
  };
  // When the page is left.
  useEffect(() => flush, []);

  const change = (next: Partial<Written>, unfinished = isUnfinished) => {
    const message = { ...written, ...next };
    setWritten(message);
    setUnfinished(unfinished);
    save(message);
  };
  /** Put other content in the editor. */
  const replace = (message: Written, { keep = false }: { readonly keep?: boolean } = {}) => {
    setWritten(message);
    setUnfinished(false);
    setRequests([]);
    setVersion((current) => current + 1);
    if (keep) save(message);
  };
  /** Nothing is left to save. */
  const clear = () => {
    cancel();
    setSaved("untouched");
    replace(startFrom(written.channel));
  };
  /** Add a question to the message, before the signature. */
  const ask = (datum: string, question: string, channel = written.channel) => {
    const { content } = written.body;
    const added = textToDocument(question).content;
    const signature = content.findLastIndex((block) =>
      variablesOf("", { type: "doc", content: [block] }).includes("sender"),
    );
    const at = signature === -1 ? content.length : signature;
    const body: MessageDocument = {
      type: "doc",
      content: isEmptyDocument(written.body)
        ? added
        : [...content.slice(0, at), ...added, ...content.slice(at)],
    };
    setRequests([...new Set([...requests, datum])]);
    setWritten({ ...written, channel, body });
    setVersion((current) => current + 1);
    save({ ...written, channel, body });
  };
  /** Show what happened with the last message in place of the editor. */
  const hasOutcome =
    outbox.deliveries[incident.id] !== undefined ||
    (!isRewriting && incident.failed?.channel === written.channel);
  return {
    hasOutcome,
    setRewriting,
    written,
    version,
    isUnfinished,
    requests,
    saved,
    change,
    replace,
    clear,
    ask,
    cancel,
    flush,
  };
}

export type MessageState = ReturnType<typeof useMessage>;
