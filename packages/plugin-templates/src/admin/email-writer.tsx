"use client";

import { useEffect, useRef, useState } from "react";

import { DeviceSwitch, EmailEditorContext, PreviewFrame, Sheet } from "../email/editor";

import type { TemplateContent } from "../content";
import type { MessageDocument } from "../email";
import type { Device, EmailEditorTools, SampleEmail, SheetProps } from "../email/editor";
import type { EditorApi } from "./editor-types";

/** Without `unfinished`: what was not complete is not in the saved text. */
const open = ({ attrs, content }: TemplateContent) => ({
  subject: typeof attrs?.subject === "string" ? attrs.subject : "",
  body: { type: "doc", content } as MessageDocument,
  unfinished: false,
});

/** The editor of an email next to how it arrives. */
export function EmailWriter({
  tools,
  initialContent,
  editable,
  preview,
  isBroken,
  onChange,
  onReady,
}: Readonly<{
  tools: EmailEditorTools;
  initialContent: TemplateContent;
  editable: boolean;
  preview: SampleEmail | null;
  isBroken: boolean;
  onChange: () => void;
  onReady: (api: EditorApi) => void;
}>) {
  const [written, setWritten] = useState(() => open(initialContent));
  const [version, setVersion] = useState(0);
  const [device, setDevice] = useState<Device>("phone");
  const latest = useRef(written);
  const show = (next: typeof written) => {
    latest.current = next;
    setWritten(next);
  };
  useEffect(() => {
    onReady({
      getContent: () => {
        const { subject, body, unfinished } = latest.current;
        return { type: "doc", attrs: { subject, unfinished }, content: body.content };
      },
      setContent: (content) => {
        show(open(content));
        setVersion((current) => current + 1);
      },
      showIssues: () => undefined,
      focusIssue: () => undefined,
    });
  }, []);
  const change: SheetProps["onChange"] = (part, unfinished = latest.current.unfinished) => {
    show({ ...latest.current, ...part, unfinished });
    onChange();
  };
  return (
    <EmailEditorContext value={tools}>
      <div className="qbs qbt-email">
        <div className="qbt-email-panes">
          <div className="qbt-email-page" inert={!editable}>
            <Sheet written={written} version={version} values={null} onChange={change} />
          </div>
          <div className="qbs-preview">
            <DeviceSwitch value={device} onChange={setDevice} />
            <PreviewFrame
              preview={preview && { sample: preview }}
              isBroken={isBroken}
              device={device}
            />
          </div>
        </div>
      </div>
    </EmailEditorContext>
  );
}
