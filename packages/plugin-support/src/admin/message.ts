"use client";

/** A message while it is written, for the composer and the preview next to it. */
import { useEffect, useRef, useState } from "react";

import { fillKnown, isEmptyDocument, textToDocument, variablesOf } from "../message";

import { paths, request } from "./api";
import { useOptions, useSupport } from "./context";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { IncidentDetail, SavedReplyInfo } from "../schemas";

/** The tab of the composer for notes of the team. */
export const NOTE = "note";
const SAVE_AFTER = 800;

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
    .filter((name) => !values[name])
    .map((name) => variables.find(({ key }) => key === name)?.label ?? name);
}

function firstMessage(incident: IncidentDetail, channels: readonly string[]): Written {
  const { draft, cause, events } = incident;
  if (draft) {
    const { channel, subject, body, reply } = draft;
    return { channel, subject, body, reply };
  }
  const [main = NOTE] = channels;
  const hasReader =
    incident.person.href !== null || incident.channels.some(({ address }) => address !== null);
  if (incident.status === "resolved" || !hasReader) return startFrom(NOTE);
  const isAnswered = events.some(({ type }) => type === "sent");
  return startFrom(main, isAnswered ? undefined : cause.replies[0], incident.variables);
}

export type Saved = "untouched" | "saving" | "failed" | Date;

/** The message of a case, saved as a draft of the user while they write. */
export function useMessage(incident: IncidentDetail) {
  const { api } = useSupport();
  const { channels } = useOptions();
  const path = `${paths.incident(incident.id)}/draft`;
  const [written, setWritten] = useState(() =>
    firstMessage(
      incident,
      channels.map(({ id }) => id),
    ),
  );
  /** Changes when the editor has to start again with other content. */
  const [version, setVersion] = useState(0);
  const [isUnfinished, setUnfinished] = useState(false);
  const [requests, setRequests] = useState<readonly string[]>([]);
  /** The address the last message went to, until the person writes another one. */
  const [sentTo, setSentTo] = useState<string | null>(null);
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
  // Leaving the page saves what is still waiting.
  useEffect(
    () => () => {
      const last = pending.current;
      if (!last) return;
      clearTimeout(last.timer);
      last.save();
    },
    [],
  );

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
    setSentTo(null);
    setVersion(version + 1);
    if (keep) save(message);
  };
  /** The message left, or the person threw it away: nothing is left to save. */
  const finish = (address: string | null = null) => {
    cancel();
    setSaved("untouched");
    replace(startFrom(written.channel));
    setSentTo(address);
  };
  const writeAnother = () => {
    setSentTo(null);
  };
  const ask = (datum: string, text: string) => {
    const { content } = written.body;
    const isEmpty = isEmptyDocument(written.body);
    const added = textToDocument(text).content;
    setRequests([...new Set([...requests, datum])]);
    const body: MessageDocument = {
      type: "doc",
      content: isEmpty ? added : [...content, ...added],
    };
    setWritten({ ...written, body });
    setVersion(version + 1);
    save({ ...written, body });
  };
  return {
    written,
    version,
    isUnfinished,
    requests,
    saved,
    sentTo,
    change,
    replace,
    finish,
    writeAnother,
    ask,
    cancel,
  };
}

export type MessageState = ReturnType<typeof useMessage>;
