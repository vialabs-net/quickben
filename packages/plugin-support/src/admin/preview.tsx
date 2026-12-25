"use client";

import { Monitor, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { request } from "./api";
import { useSupport, useText } from "./context";
import { line } from "./icons";
import { classes } from "./parts";

import type { MessageDocument } from "../document";
import type { ReplyPreview } from "../schemas";

export interface PreviewRequest {
  readonly channel: string;
  readonly subject: string;
  readonly body: MessageDocument;
  readonly incidents: readonly string[];
  /** Whose message to show. */
  readonly sample?: string;
}

const DELAY = 350;

/** The message as the server will send it. The last answer stays while the next one comes. */
export function usePreview(message: PreviewRequest | null) {
  const { apiUrl } = useSupport();
  const [preview, setPreview] = useState<ReplyPreview | null>(null);
  const [isBroken, setBroken] = useState(false);
  const body = message && JSON.stringify(message);
  useEffect(() => {
    if (body === null) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      request<ReplyPreview>(apiUrl, "POST", "/support/replies/preview", JSON.parse(body))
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
  }, [apiUrl, body]);
  return { preview, isBroken };
}

export type Device = "phone" | "computer";

export function DeviceSwitch({
  value,
  onChange,
}: Readonly<{ value: Device; onChange: (value: Device) => void }>) {
  const { t } = useText();
  return (
    <div className="qbs-pair" role="group" aria-label={t("preview.device")}>
      {(["phone", "computer"] as const).map((device) => (
        <button
          key={device}
          type="button"
          aria-pressed={device === value}
          aria-label={t(`preview.${device}`)}
          title={t(`preview.${device}`)}
          onClick={() => {
            onChange(device);
          }}
        >
          {device === "phone" ? <Smartphone {...line(14)} /> : <Monitor {...line(15)} />}
        </button>
      ))}
    </div>
  );
}

/** The email in a frame of its own: the page cannot change how it looks. */
export function PreviewFrame({
  preview,
  isBroken,
  device,
}: Readonly<{ preview: ReplyPreview | null; isBroken: boolean; device: Device }>) {
  const { t } = useText();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(360);
  const sample = preview?.sample ?? null;
  const measure = () => {
    const content = frame.current?.contentDocument?.documentElement;
    if (content) setHeight(content.scrollHeight);
  };
  useEffect(measure, [device]);
  if (isBroken) return <p className="qbs-hint">{t("preview.failed")}</p>;
  if (!sample) return <span className="qbs-bone qbs-bone-sheet" aria-busy="true" />;
  return (
    <div className={classes("qbs-sheet", device === "computer" && "qbs-sheet-wide")}>
      <h3>{sample.subject || t("composer.noSubject")}</h3>
      {/* Without scripts. Same origin, only to measure it. */}
      <iframe
        ref={frame}
        title={t("preview.title")}
        sandbox="allow-same-origin"
        srcDoc={sample.html}
        style={{ height }}
        onLoad={measure}
      />
    </div>
  );
}
