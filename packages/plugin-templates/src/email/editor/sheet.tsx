"use client";

import { lazy, Suspense } from "react";

import { useEmailText as useText } from "./context";

import type { MessageDocument } from "../document";
import type { VariableValues } from "../message";
import type { Snippet } from "./editor-blocks";

const MessageEditor = lazy(() => import("./message-editor"));

export interface SheetProps {
  readonly written: { readonly subject: string; readonly body: MessageDocument };
  readonly version: number | string;
  readonly values: VariableValues | null;
  readonly replies?: readonly Snippet[];
  readonly onReply?: (id: string) => void;
  readonly onChange: (
    change: { subject?: string; body?: MessageDocument },
    unfinished?: boolean,
  ) => void;
  readonly onSend?: () => void;
}

const nothing: readonly Snippet[] = [];

/** The subject of an email and the page where it is written. */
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
        <span>{t("editor.subject")}</span>
        <input
          maxLength={200}
          value={written.subject}
          placeholder={t("editor.subjectHint")}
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
            label={t("editor.body")}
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
