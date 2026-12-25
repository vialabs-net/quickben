"use client";

import { useState } from "react";

import { ApiError, request } from "./api";
import { useSupport, useText } from "./context";

import type { SupportMessageKey } from "./messages";

const reasons = {
  already_open: "error.already_open",
  resolved: "error.resolved",
  erased: "error.erased",
  merged: "error.merged",
  unclassified: "error.unclassified",
  title_taken: "error.title_taken",
  no_recipient: "error.no_recipient",
  empty_message: "error.empty_message",
  no_subject: "error.no_subject",
  loose_variable: "error.loose_variable",
  incomplete: "error.incomplete",
  not_waiting: "error.not_waiting",
  wrote_again: "error.wrote_again",
  too_many: "error.too_many",
  recipients_changed: "error.recipients_changed",
  request_changed: "error.request_changed",
  sending: "error.sending",
} as const satisfies Readonly<Record<string, SupportMessageKey>>;

export function useErrorText() {
  const { t } = useText();
  return (error: unknown): string => {
    if (!(error instanceof ApiError)) return t("error.failed");
    if (error.status === 0) return t("error.offline");
    if (error.status === 401 || error.status === 403) return t("error.forbidden");
    if (error.status === 400) return t("error.invalid");
    const { reason, details } = error;
    if (reason === null || !Object.hasOwn(reasons, reason)) return t("error.failed");
    const { number, limit } = details;
    return t(reasons[reason as keyof typeof reasons], {
      number: typeof number === "number" ? number : "",
      limit: typeof limit === "number" ? limit : "",
    });
  };
}

/** Run one change at a time. An error is shown as a notice and gives `undefined`. */
export function useAction() {
  const { notify } = useSupport();
  const errorText = useErrorText();
  const [isBusy, setBusy] = useState(false);
  const run = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    if (isBusy) return undefined;
    setBusy(true);
    try {
      return await work();
    } catch (error) {
      notify({ text: errorText(error), tone: "bad" });
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { run, isBusy };
}

const MAX_MB = 5;

/** Saves an image of a message and gives its address. */
export function useImageUpload() {
  const { api, notify } = useSupport();
  const { t } = useText();
  const { run } = useAction();
  return async (file: File): Promise<string | null> => {
    if (!file.type.startsWith("image/") || file.size > MAX_MB * 1024 * 1024) {
      notify({ text: t("editor.imageLimit", { size: MAX_MB }), tone: "bad" });
      return null;
    }
    const saved = await run(() => request<{ url: string }>(api, "POST", "/support/images", file));
    return saved?.url ?? null;
  };
}
