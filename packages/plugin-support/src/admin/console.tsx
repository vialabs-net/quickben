"use client";

import { CloudOff } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SWRConfig } from "swr";

import { useOptionsData } from "./api";
import { BoardPage } from "./board-page";
import { CausePage } from "./cause-page";
import { CausesPage } from "./causes-page";
import { OptionsContext, SupportContext, useRoute, useText } from "./context";
import { GroupPage } from "./group-page";
import { IncidentPage } from "./incident-page";
import { ActionButton, Empty } from "./parts";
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

const SHOWN = 6000;

function NoticeBar({ notice, onClose }: Readonly<{ notice: Notice; onClose: () => void }>) {
  const { t } = useText();
  useEffect(() => {
    const timer = setTimeout(onClose, SHOWN);
    return () => {
      clearTimeout(timer);
    };
  }, [notice, onClose]);
  const { text, tone, undo } = notice;
  return (
    <div className="qbs-notice" role={tone === "bad" ? "alert" : "status"} data-tone={tone}>
      <span>{text}</span>
      {undo && (
        <button
          type="button"
          onClick={() => {
            onClose();
            undo();
          }}
        >
          {t("action.undo")}
        </button>
      )}
    </div>
  );
}

function Page() {
  const [section, id, part, reply] = useRoute().segments;
  if (section === "incidents" && id) return <IncidentPage key={id} id={id} />;
  if (section === "causes" && id && part === "replies" && reply) {
    return <ReplyPage cause={id} reply={reply} />;
  }
  if (section === "causes" && id) return <CausePage key={id} id={id} />;
  if (section === "causes") return <CausesPage />;
  if (section === "unclassified") return <UnclassifiedPage />;
  if (section === "group") return <GroupPage />;
  return <BoardPage />;
}

function Content() {
  const { t } = useText();
  const { data, error, mutate } = useOptionsData();
  if (data) {
    return (
      <OptionsContext value={data}>
        <Page />
      </OptionsContext>
    );
  }
  if (!error)
    return <div className="qbs-loading" aria-busy="true" aria-label={t("board.loading")} />;
  const isForbidden = error.status === 401 || error.status === 403;
  return (
    <Empty
      icon={CloudOff}
      title={t(isForbidden ? "console.forbidden" : "board.failed")}
      text={t(isForbidden ? "console.forbiddenHint" : "board.failedHint")}
    >
      {!isForbidden && (
        <ActionButton onClick={() => void mutate()}>{t("action.retry")}</ActionButton>
      )}
    </Empty>
  );
}

/**
 * The screens of support, to put inside the page of another app. Serve it at `basePath` and
 * everything under it, inside `AdminI18nProvider` and an element with the `qb-root` class.
 */
export function SupportConsole({ apiUrl, basePath, send = sendWithFetch }: SupportConsoleProps) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cache] = useState(() => new Map());
  const value = useMemo(
    () => ({
      api: { url: apiUrl.replace(/\/$/, ""), send },
      basePath: basePath.replace(/\/$/, ""),
      notify: setNotice,
    }),
    [apiUrl, basePath, send],
  );
  const close = useMemo(
    () => () => {
      setNotice(null);
    },
    [],
  );
  return (
    <SWRConfig value={{ provider: () => cache }}>
      <SupportContext value={value}>
        <div className="qbs">
          <Content />
          {notice && <NoticeBar notice={notice} onClose={close} />}
        </div>
      </SupportContext>
    </SWRConfig>
  );
}
