"use client";

import { Toast } from "@quickben/admin/ui";
import { EmailEditorContext } from "@quickben/plugin-templates/email/editor";
import { Lock } from "lucide-react";
import { useMemo, useState } from "react";
import { SWRConfig } from "swr";

import { useErrorText, useImageUpload } from "./action";
import { useOptionsData } from "./api";
import { BoardPage } from "./board-page";
import { CausePage } from "./cause-page";
import { CausesPage } from "./causes-page";
import { OptionsContext, SupportContext, useIsLead, useRoute, useText } from "./context";
import { GroupPage } from "./group-page";
import { IncidentPage } from "./incident-page";
import { GRACE, useOutboxState } from "./outbox";
import { Empty, Failed, Loading } from "./parts";
import { ReplyPage } from "./reply-page";
import { UnclassifiedPage } from "./unclassified-page";

import type { Send } from "./api";
import type { Notice } from "./context";

export interface SupportConsoleProps {
  /** Address of the Quickben API, e.g. `/api`. */
  readonly apiUrl: string;
  /** Path where the app shows the console, e.g. `/support`. */
  readonly basePath: string;
  /**
   * Sends the requests instead of `fetch`, e.g. to add `credentials: "include"` when the API is
   * on another origin, or to renew the session and try again. Keep the same function between
   * renders.
   */
  readonly send?: Send;
}

const sendWithFetch: Send = (url, init) => fetch(url, init);

function Page() {
  const [section, id, part, reply] = useRoute().segments;
  const isLead = useIsLead();
  if (section === "incidents" && id) return <IncidentPage key={id} id={id} />;
  if (isLead && section === "causes" && id && part === "replies" && reply) {
    return <ReplyPage cause={id} reply={reply} />;
  }
  if (section === "causes" && id) return <CausePage key={id} id={id} />;
  if (section === "causes") return <CausesPage />;
  if (section === "unclassified") return <UnclassifiedPage />;
  if (isLead && section === "group") return <GroupPage />;
  return <BoardPage />;
}

function Content() {
  const { t } = useText();
  const { data, error, mutate } = useOptionsData();
  const upload = useImageUpload();
  if (data) {
    return (
      <OptionsContext value={data}>
        <EmailEditorContext value={data.images ? { ...data, upload } : data}>
          <Page />
        </EmailEditorContext>
      </OptionsContext>
    );
  }
  if (!error) return <Loading label={t("board.loading")} />;
  return error.status === 401 || error.status === 403 ? (
    <Empty icon={Lock} title={t("console.forbidden")} text={t("console.forbiddenHint")} />
  ) : (
    <Failed title={t("board.failed")} onRetry={mutate} />
  );
}

/**
 * The screens of support, to put inside the page of another app. Serve it at `basePath` and
 * everything under it, inside `AdminI18nProvider` and an element with the `qb-root` class.
 */
export function SupportConsole({ apiUrl, basePath, send = sendWithFetch }: SupportConsoleProps) {
  const { t } = useText();
  const errorText = useErrorText();
  const [notice, setNotice] = useState<(Notice & { readonly id: string }) | null>(null);
  const notify = (next: Notice) => {
    setNotice({ ...next, id: crypto.randomUUID() });
  };
  const [cache] = useState(() => new Map());
  const outbox = useOutboxState((error, isLost) => {
    notify({ text: isLost ? t("outbox.lost") : errorText(error), tone: "bad" });
  });
  const api = useMemo(() => ({ url: apiUrl.replace(/\/$/, ""), send }), [apiUrl, send]);
  const value = { api, basePath: basePath.replace(/\/$/, ""), notify, outbox };
  return (
    <SWRConfig value={{ provider: () => cache }}>
      <SupportContext value={value}>
        <div className="qbs">
          <Content />
          {notice && (
            <Toast
              key={notice.id}
              className="qbs-notice"
              message={notice.text}
              tone={notice.tone === "bad" ? "error" : "success"}
              duration={GRACE}
              {...(notice.undo
                ? { action: { label: t("action.undo"), onClick: notice.undo } }
                : {})}
            />
          )}
        </div>
      </SupportContext>
    </SWRConfig>
  );
}
