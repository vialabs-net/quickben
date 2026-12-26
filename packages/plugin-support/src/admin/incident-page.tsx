"use client";

import { Menu, MenuItem, MenuOptions } from "@quickben/plugin-templates/email/editor";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Ellipsis,
  RotateCcw,
  Tag,
  Undo2,
  UsersRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { paths, useBoard, useIncident } from "./api";
import { formatQuery, isOpen, parseQuery, sortCards, sorts, visibleCards } from "./board";
import { causeText } from "./board-page";
import { AssigneeItems, StatusItems } from "./case-menus";
import { CausePicker } from "./cause-picker";
import { Composer } from "./composer";
import {
  calling,
  Go,
  useGo,
  useIsLead,
  useNow,
  useOptions,
  usePreference,
  useRoute,
  useText,
} from "./context";
import { CauseDialog, ContactDialog, HandOffDialog, ReopenDialog, ResolveDialog } from "./dialogs";
import { personName } from "./format";
import { line, StatusIcon } from "./icons";
import { useChannels, useMessage } from "./message";
import { useCaseOperations } from "./operations";
import {
  ActionButton,
  Avatar,
  buttonLook,
  Crumbs,
  DueText,
  Failed,
  Loading,
  Missing,
  Steps,
  Tabs,
} from "./parts";
import { DeviceSwitch, PreviewFrame, usePreview } from "./preview";
import { SidePanel } from "./side-panel";
import { Timeline } from "./timeline";

import type { Card, IncidentDetail } from "../schemas";
import type { MessageState } from "./message";
import type { Device } from "./preview";

type Part = "history" | "reply" | "preview" | "data";
type Opened = "resolve" | "reopen" | "contact" | "handoff" | { readonly create: string };

function CaseSelects({
  incident,
  onResolve,
}: Readonly<{ incident: IncidentDetail; onResolve: () => void }>) {
  const { t } = useText();
  const { move } = useCaseOperations();
  const { status, assignee } = incident;
  const isClosed = !isOpen(incident);
  const name = assignee ? (assignee.name ?? "") : null;
  const more = !isClosed && <ChevronDown {...line(14)} />;
  return (
    <>
      <Menu
        label={t("case.status", { status: t(`status.${status}`) })}
        className="qbs-select"
        disabled={isClosed}
        button={
          <>
            <StatusIcon status={status} />
            <span className="qbs-long">{t(`status.${status}`)}</span>
            <span className="qbs-short">
              {t(status === "waiting" ? "status.waitingShort" : `status.${status}`)}
            </span>
            {more}
          </>
        }
      >
        <StatusItems
          card={incident}
          onMove={(next) => {
            if (next === "resolved") onResolve();
            else void move(incident, next);
          }}
        />
      </Menu>
      <Menu
        label={t("case.assigneeIs", { name: name ?? t("assignee.none") })}
        className="qbs-select"
        disabled={isClosed}
        button={
          <>
            <Avatar name={name} small />
            <span>{name ?? t("assignee.none")}</span>
            {more}
          </>
        }
      >
        <AssigneeItems card={incident} />
      </Menu>
    </>
  );
}

function CauseLine({
  incident,
  onCreate,
}: Readonly<{ incident: IncidentDetail; onCreate: (title: string) => void }>) {
  const { i18n, t } = useText();
  const { detector } = useOptions();
  const { set } = useCaseOperations();
  const isLead = useIsLead();
  const { cause, sameCause, detectedCause, events } = incident;
  const canChange = isOpen(incident);
  const choose = (id: string) => void set(incident.id, "cause", id);
  const chooser = events.findLast(({ type, actorName }) => type === "cause" && actorName);
  const origin = () => {
    if (cause.confirmed) {
      return chooser
        ? t("cause.confirmedBy", { name: chooser.actorName ?? "" })
        : t("cause.confirmed");
    }
    return detectedCause ? t("cause.detected", { detector: i18n.text(detector) }) : null;
  };
  return (
    <div className="qbs-cause-line">
      <Tag {...line(15)} />
      {cause.unclassified ? (
        <b>{t("cause.unclassified")}</b>
      ) : (
        <>
          <Go to={`/causes/${cause.id}`} className="qbs-cause-title">
            {cause.title}
          </Go>
          <span className="qbs-soft">{origin()}</span>
          {canChange && !cause.confirmed && detectedCause && (
            <ActionButton small onClick={calling(choose, cause.id)}>
              {t("cause.confirm")}
            </ActionButton>
          )}
        </>
      )}
      {canChange && (
        <CausePicker
          process={incident.process}
          step={incident.step}
          value={cause.unclassified ? null : cause.id}
          label={t("cause.choose")}
          className={buttonLook(cause.unclassified ? "secondary" : "ghost", true)}
          button={t(cause.unclassified ? "cause.choose" : "action.change")}
          onSelect={({ id }) => {
            choose(id);
          }}
          onCreate={onCreate}
        />
      )}
      {isLead && sameCause.count > 0 && !cause.unclassified && (
        <Go to={`/group?cause=${cause.id}`} className="qbs-others">
          <UsersRound {...line(15)} />
          {t("case.others", { count: sameCause.count })}
        </Go>
      )}
    </div>
  );
}

/** The case before and after this one in the list of the board it was opened from. */
function useQueue(id: string) {
  const { user } = useOptions();
  const go = useGo();
  const query = parseQuery(useRoute().params, user.level);
  const [sort] = usePreference("sort", sorts);
  const cards = useBoard().data?.incidents ?? [];
  const queue = sortCards(visibleCards(cards, query, user.id), sort).filter(
    (card) => card.id === id || isOpen(card) || query.scope === "resolved",
  );
  const back = formatQuery(query);
  const index = queue.findIndex((card) => card.id === id);
  const stepTo = (next: Card | undefined) =>
    next ? calling(go, `/incidents/${next.id}${back}`) : null;
  return {
    back,
    place: index + 1,
    count: queue.length,
    previous: index > 0 ? stepTo(queue[index - 1]) : null,
    next: index >= 0 ? stepTo(queue[index + 1]) : null,
    first: stepTo(queue.find((card) => card.id !== id)),
  };
}

function CaseMore({
  incident,
  onHandOff,
}: Readonly<{ incident: IncidentDetail; onHandOff: () => void }>) {
  const { t } = useText();
  const { send, act, set } = useCaseOperations();
  const takeBack = () =>
    void act(() => send("POST", `${paths.incident(incident.id)}/handoff`, { resolver: "support" }));
  return (
    <Menu
      label={t("case.more")}
      className="qbs-icon-btn"
      align="end"
      button={<Ellipsis {...line(17)} />}
    >
      <MenuOptions
        title={t("cause.severity")}
        options={["high", "normal", "low"]}
        value={incident.severity}
        nameOf={(severity) => t(`severity.${severity}`)}
        onChange={(severity) => void set(incident.id, "severity", severity)}
      />
      <hr />
      {incident.resolver === "support" ? (
        <MenuItem icon={<ArrowRight {...line(15)} />} onSelect={onHandOff}>
          {t("handoff.open")}
        </MenuItem>
      ) : (
        <MenuItem icon={<Undo2 {...line(15)} />} onSelect={takeBack}>
          {t("handoff.back")}
        </MenuItem>
      )}
    </Menu>
  );
}

function CaseDialogs({
  incident,
  opened,
  onClose,
}: Readonly<{ incident: IncidentDetail; opened: Opened; onClose: () => void }>) {
  const { t } = useText();
  const { set } = useCaseOperations();
  if (typeof opened === "object") {
    return (
      <CauseDialog
        title={opened.create}
        process={incident.process}
        action={t("cause.createAndUse")}
        onClose={onClose}
        onSaved={(cause) => void set(incident.id, "cause", cause)}
      />
    );
  }
  switch (opened) {
    case "resolve":
      return <ResolveDialog card={incident} onClose={onClose} />;
    case "reopen":
      return <ReopenDialog card={incident} onClose={onClose} />;
    case "contact":
      return <ContactDialog incident={incident} onClose={onClose} />;
    case "handoff":
      return <HandOffDialog incident={incident} onClose={onClose} />;
  }
}

function CaseSide({
  incident,
  message,
  part,
  canWrite,
  isWide,
  onAsk,
  onOpen,
}: Readonly<{
  incident: IncidentDetail;
  message: MessageState;
  part: Part;
  canWrite: boolean;
  isWide: boolean;
  onAsk: () => void;
  onOpen: (opened: Opened) => void;
}>) {
  const { t } = useText();
  const channels = useChannels(incident);
  const now = useNow();
  const [device, setDevice] = usePreference<Device>("device", ["phone", "computer"]);
  const [panel, setPanel] = useState<"data" | "preview">("data");
  const isPreview = canWrite && (isWide || panel === "preview" || part === "preview");
  const { channel, subject, body } = message.written;
  const { preview, isBroken } = usePreview(
    isPreview ? { channel, subject, body, incidents: [incident.id] } : null,
  );
  // What is asked goes in the message, also when a note was being written.
  const target = channels.find(({ id }) => id === channel) ?? channels[0];
  return (
    <aside className="qbs-side" aria-label={t("case.data")}>
      <div className="qbs-side-head">
        {isWide || !canWrite ? (
          <h2>{t(isWide ? "preview.title" : "case.data")}</h2>
        ) : (
          <Tabs
            className="qbs-tabs"
            label={t("case.panel")}
            options={[
              { id: "data", label: t("case.data") },
              { id: "preview", label: t("preview.title") },
            ]}
            value={panel}
            onChange={setPanel}
          />
        )}
        {isPreview && (
          <>
            <span className="qbs-end" />
            <DeviceSwitch value={device} onChange={setDevice} />
          </>
        )}
      </div>
      {isPreview ? (
        <div className="qbs-preview">
          <PreviewFrame preview={preview} isBroken={isBroken} device={device} />
        </div>
      ) : (
        <SidePanel
          incident={incident}
          now={now}
          asked={message.requests}
          onContact={calling(onOpen, "contact")}
          onAsk={
            target
              ? (key, question) => {
                  message.ask(key, question, target.id);
                  onAsk();
                }
              : null
          }
        >
          <CaseSelects incident={incident} onResolve={calling(onOpen, "resolve")} />
        </SidePanel>
      )}
    </aside>
  );
}

const SPACE = 12;

/** Shows the last event and the message, also while the editor loads, until the person moves. */
function useLatest(shown: string) {
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = page.current;
    const [history, composer] = element?.children ?? [];
    if (!element || !history || !composer) return;
    const observer = new ResizeObserver(() => {
      // The page stops at its end. Only a message that does not fit shows from its start.
      element.scrollTop = history.clientHeight - SPACE;
    });
    observer.observe(history);
    observer.observe(composer);
    const stop = () => {
      observer.disconnect();
    };
    const moves = ["pointerdown", "wheel", "keydown"] as const;
    for (const type of moves) element.addEventListener(type, stop, { passive: true });
    return () => {
      stop();
      for (const type of moves) element.removeEventListener(type, stop);
    };
  }, [shown]);
  return page;
}

function Case({ incident }: Readonly<{ incident: IncidentDetail }>) {
  const { t } = useText();
  const now = useNow();
  const queue = useQueue(incident.id);
  const [wide, setWide] = usePreference("composer", ["normal", "wide"]);
  const [part, setPart] = useState<Part>("history");
  const [opened, setOpened] = useState<Opened | null>(null);
  const message = useMessage(incident);
  const canResolve = isOpen(incident);
  const channel = useChannels(incident).find(({ id }) => id === message.written.channel);
  const canWrite = channel?.format === "email" && !message.hasOutcome;
  const isWide = wide === "wide" && canWrite;
  const last = incident.events.at(-1)?.id;
  const page = useLatest([last, message.version, message.hasOutcome, isWide, part].join());
  const closing = (small: boolean) => (
    <ActionButton
      small={small}
      icon={canResolve ? Check : RotateCcw}
      onClick={calling(setOpened, canResolve ? "resolve" : "reopen")}
    >
      {t(canResolve ? "action.resolve" : "action.reopen")}
    </ActionButton>
  );
  const parts: { id: Part; label: string }[] = [
    { id: "history", label: t("case.history") },
    { id: "reply", label: t("case.reply") },
    ...(canWrite ? [{ id: "preview" as const, label: t("preview.title") }] : []),
    { id: "data", label: t("case.data") },
  ];

  return (
    <>
      <header className="qbs-page-head">
        <Crumbs path={[[queue.back, t("board.title")]]} here={incident.number}>
          <span className="qbs-end" />
          <Steps {...queue} />
          <span className="qbs-phone-only">{closing(true)}</span>
        </Crumbs>
        <div className="qbs-title">
          <div>
            <h1>{personName(incident)}</h1>
            <DueText card={incident} now={now} />
          </div>
          <span className="qbs-end" />
          <span className="qbs-desk-only">
            <CaseSelects incident={incident} onResolve={calling(setOpened, "resolve")} />
            {canResolve && (
              <CaseMore incident={incident} onHandOff={calling(setOpened, "handoff")} />
            )}
            {closing(false)}
          </span>
        </div>
        <CauseLine
          incident={incident}
          onCreate={(title) => {
            setOpened({ create: title });
          }}
        />
        {incident.summary && incident.cause.unclassified && (
          <p className="qbs-what">{causeText(t, incident)}</p>
        )}
        <Tabs
          className="qbs-tabs qbs-phone-tabs"
          label={t("case.parts")}
          options={parts}
          value={part}
          onChange={setPart}
        />
      </header>
      <div className="qbs-case" data-part={part} data-wide={isWide || undefined}>
        <section ref={page} className="qbs-main" aria-label={t("case.historyAndReply")}>
          <Timeline incident={incident} now={now} />
          <Composer
            incident={incident}
            message={message}
            isWide={isWide}
            onWide={(value) => {
              setWide(value ? "wide" : "normal");
            }}
            onContact={calling(setOpened, "contact")}
            onNext={queue.first}
          />
        </section>
        <CaseSide
          incident={incident}
          message={message}
          part={part}
          canWrite={canWrite}
          isWide={isWide}
          onAsk={calling(setPart, "reply")}
          onOpen={setOpened}
        />
      </div>
      {opened && (
        <CaseDialogs incident={incident} opened={opened} onClose={calling(setOpened, null)} />
      )}
    </>
  );
}

export function IncidentPage({ id }: Readonly<{ id: string }>) {
  const { t } = useText();
  const { data, error, mutate } = useIncident(id);
  if (data) return <Case key={id} incident={data} />;
  if (!error) return <Loading label={t("board.loading")} />;
  return error.status === 404 ? (
    <Missing title={t("case.notFound")} text={t("case.notFoundHint")} back={t("board.title")} />
  ) : (
    <Failed title={t("case.failed")} onRetry={mutate} />
  );
}
