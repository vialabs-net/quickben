"use client";

import { useEffect, useState } from "react";

import { request } from "./api";
import { useSupport } from "./context";

import type { ReplyPreview } from "../schemas";
import type { MessageDocument } from "@quickben/plugin-templates/email";

export { DeviceSwitch, PreviewFrame } from "@quickben/plugin-templates/email/editor";
export type { Device } from "@quickben/plugin-templates/email/editor";

export interface PreviewRequest {
  readonly channel: string;
  readonly subject: string;
  readonly body: MessageDocument;
  readonly incidents: readonly string[];
  readonly sample?: string;
}

const DELAY = 350;

/**
 * The message as the server will send it. The last answer stays while the next one comes. It is
 * read again when `stamp` changes.
 */
export function usePreview(message: PreviewRequest | null, stamp = "") {
  const { api } = useSupport();
  const [preview, setPreview] = useState<ReplyPreview | null>(null);
  const [isBroken, setBroken] = useState(false);
  const body = message && JSON.stringify(message);
  useEffect(() => {
    if (body === null) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      request<ReplyPreview>(api, "POST", "/support/replies/preview", JSON.parse(body))
        .then((next) => {
          if (!isCurrent) return;
          setPreview(next);
          setBroken(false);
        })
        .catch(() => {
          if (isCurrent) setBroken(true);
        });
    }, DELAY);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [api, body, stamp]);
  return { preview, isBroken };
}
