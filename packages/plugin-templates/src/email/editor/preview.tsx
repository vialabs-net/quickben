"use client";

import { Monitor, Smartphone } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { EmailEditorContext, useEmailText as useText } from "./context";
import { clock, excerptOf, initials, Pair } from "./parts";

import type { ReactNode } from "react";

/** An email as `name` gets it. */
export interface SampleEmail {
  readonly name: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export type Device = "phone" | "computer";

export function DeviceSwitch({
  value,
  onChange,
}: Readonly<{ value: Device; onChange: (value: Device) => void }>) {
  const { t } = useText();
  return (
    <Pair
      label={t("preview.device")}
      options={[
        { id: "phone", name: t("preview.phone"), icon: Smartphone },
        { id: "computer", name: t("preview.computer"), icon: Monitor },
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

/** The email in the inbox and open, in a frame of its own: the page cannot change how it looks. */
export function PreviewFrame({
  preview,
  isBroken,
  device,
}: Readonly<{
  preview: { readonly sample: SampleEmail | null } | null;
  isBroken: boolean;
  device: Device;
}>) {
  const { i18n, t } = useText();
  const { brand } = use(EmailEditorContext);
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
  const subject = sample.subject || t("preview.noSubject");
  const sender = (children: ReactNode) => (
    <div className="qbs-sender">
      <span className="qbs-avatar">{initials(brand.name)}</span>
      <b className="qbs-cut">{brand.name}</b>
      <time>{clock(i18n, new Date())}</time>
      {children}
    </div>
  );
  return (
    <div className="qbs-mailbox" data-device={device}>
      <h3>{t("preview.inbox")}</h3>
      <div className="qbs-sheet">
        {sender(
          <>
            <b className="qbs-cut">{subject}</b>
            <span className="qbs-cut">{excerptOf(sample.text)}</span>
          </>,
        )}
      </div>
      <h3>{t("preview.open")}</h3>
      <div className="qbs-sheet">
        {sender(<span className="qbs-cut">{t("preview.to", { name: sample.name })}</span>)}
        <h4>{subject}</h4>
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
    </div>
  );
}
