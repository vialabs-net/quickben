"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudOff,
  Ellipsis,
  RotateCcw,
  Tag,
  UsersRound,
} from "lucide-react";
import { useRef, useState } from "react";

import { statuses } from "../records";

import { paths, useBoard, useIncident } from "./api";
import { formatQuery, parseQuery, sortCards, sorts, visibleCards } from "./board";
import { causeText } from "./board-page";
import { CausePicker } from "./cause-picker";
import { Composer } from "./composer";
import {
  Go,
  useGo,
  useNow,
  useOptions,
  usePreference,
  useRoute,
  useSupport,
  useText,
} from "./context";
import { CauseDialog, ContactDialog, HandOffDialog, ReopenDialog, ResolveDialog } from "./dialogs";
import { line, StatusIcon } from "./icons";
import { Menu, MenuItem } from "./menu";
import { useMessage } from "./message";
import { useCaseOperations } from "./operations";
import { ActionButton, Avatar, buttonLook, Crumb, DueText, Empty, IconButton, Tabs } from "./parts";
import { DeviceSwitch, PreviewFrame, usePreview } from "./preview";
import { SidePanel } from "./side-panel";
import { Timeline } from "./timeline";

import type { Card, IncidentDetail } from "../schemas";
import type { MessageState } from "./message";
import type { MessageEditorHandle } from "./message-editor";
import type { Device } from "./preview";
import type { ReactNode, RefObject } from "react";

type Part = "history" | "reply" | "preview" | "data";
type Opened = "resolve" | "reopen" | "contact" | "handoff" | { readonly create: string };

/** The state of the case and who has it. */
function CaseSelects({
  incident,
  onResolve,
}: Readonly<{ incident: IncidentDetail; onResolve: () => void }>) {
  const { t } = useText();
  const { staff, user } = useOptions();
  const { assign, move } = useCaseOperations();
  const { status, assignee } = incident;
  const people = staff.toSorted((a, b) => Number(b.id === user.id) - Number(a.id === user.id));
  const isClosed = status === "resolved";
  return (
    <>
      <Menu
        label={t("case.status", { status: t(`status.${status}`) })}
        className="qbs-select"
        disabled={isClosed}
        button={
          <>
            <StatusIcon status={status} />
            <span>{t(`status.${status}`)}</span>
            {!isClosed && <ChevronDown {...line(14)} />}
          </>
        }
      >
        {(close) =>
          statuses.map((next) => (
            <MenuItem
              key={next}
              icon={<StatusIcon status={next} size={15} />}
              checked={next === status}
              onSelect={() => {
                close();
                if (next === status) return;
                if (next === "resolved") onResolve();
                else void move(incident, next);
              }}
            >
              {t(next === "resolved" ? "action.resolveMore" : `status.${next}`)}
            </MenuItem>
          ))
        }
      </Menu>
      <Menu
        label={t("case.assigneeIs", { name: assignee?.name ?? t("assignee.none") })}
        className="qbs-select"
        disabled={isClosed}
        button={
          <>
            <Avatar name={assignee ? (assignee.name ?? "") : null} small />
            <span>{assignee ? assignee.name : t("assignee.none")}</span>
            {!isClosed && <ChevronDown {...line(14)} />}
          </>
        }
      >
        {(close) => (
          <>
            {people.map(({ id, name }) => (
              <MenuItem
                key={id}
                icon={<Avatar name={name} small />}
                checked={id === assignee?.id}
                onSelect={() => {
                  close();
                  if (id !== assignee?.id) void assign(incident, id);
                }}
              >
                {id === user.id ? t("assignee.me", { name }) : name}
              </MenuItem>
            ))}
            <MenuItem
              icon={<Avatar name={null} small />}
              checked={assignee === null}
              onSelect={() => {
                close();
                if (assignee) void assign(incident, null);
              }}
            >
              {t("assignee.none")}
            </MenuItem>
          </>
        )}
      </Menu>
    </>
  );
}

function CauseLine({
  incident,
  onCreate,
}: Readonly<{ incident: IncidentDetail; onCreate: (title: string) => void }>) {
  const { t } = useText();
  const { send, run } = useCaseOperations();
  const { cause, sameCause, detectedCause } = incident;
  const isOpen = incident.status !== "resolved";
  const choose = (id: string) =>
    void run(() => send("PUT", `${paths.incident(incident.id)}/cause`, { cause: id }));
  const others = sameCause.count > 0 && !cause.unclassified && (
    <Go to={`/group?cause=${cause.id}`} className="qbs-others">
      <UsersRound {...line(15)} />
      {t("case.others", { count: sameCause.count })}
    </Go>
  );
  return (
    <div className="qbs-cause-line">
      <Tag {...line(15)} />
      {cause.unclassified ? (
        <b>{t("cause.unclassified")}</b>
      ) : (
        <Go to={`/causes/${cause.id}`} className="qbs-cause-title">
          {cause.title}
        </Go>
      )}
      {!cause.unclassified && cause.confirmed && (
        <span className="qbs-soft qbs-with-icon">
          <Check {...line(13)} />
          {t("cause.confirmed")}
        </span>
      )}
      {!cause.unclassified && !cause.confirmed && detectedCause && (
        <>
          <span className="qbs-soft">{t("cause.detected")}</span>
          {isOpen && (
            <ActionButton
              small
              onClick={() => {
                choose(cause.id);
              }}
            >
              {t("cause.confirm")}
            </ActionButton>
          )}
        </>
      )}
      {isOpen && (
        <CausePicker
          process={incident.process}
          step={incident.step}
          value={cause.unclassified ? null : cause.id}
          label={t("cause.choose")}
          className={buttonLook(cause.unclassified ? "secondary" : "ghost", true)}
          button={t(cause.unclassified ? "cause.choose" : "cause.change")}
          onSelect={({ id }) => {
            choose(id);
          }}
          onCreate={onCreate}
        />
      )}
      {others}
    </div>
  );
}

/** The case before and after this one in the list of the board it was opened from. */
function useQueue(id: string) {
  const { user } = useOptions();
  const go = useGo();
  const query = parseQuery(useRoute().params);
  const [sort] = usePreference("sort", sorts);
  const cards = useBoard().data?.incidents ?? [];
  const queue = sortCards(visibleCards(cards, query, user.id), sort).filter(
    (card) => card.id === id || card.status !== "resolved" || query.scope === "resolved",
  );
  const back = formatQuery(query);
  const index = queue.findIndex((card) => card.id === id);
  const stepTo = (next: Card | undefined) =>
    next
      ? () => {
          go(`/incidents/${next.id}${back}`);
        }
      : null;
  return {
    back,
    place: index + 1,
    count: queue.length,
    previous: index > 0 ? stepTo(queue[index - 1]) : null,
    next: index >= 0 ? stepTo(queue[index + 1]) : null,
    first: stepTo(queue.find((card) => card.id !== id)),
  };
}

type Queue = ReturnType<typeof useQueue>;

function CaseCrumbs({
  number,
  queue,
  children,
}: Readonly<{ number: number; queue: Queue; children: ReactNode }>) {
  const { t } = useText();
  const { back, place, count, previous, next } = queue;
  return (
    <div className="qbs-crumbs">
      <Go to={back} className="qbs-icon-btn" aria-label={t("board.back")}>
        <ArrowLeft {...line(17)} />
      </Go>
      <Go to={back} className="qbs-crumb-link">
        {t("board.title")}
      </Go>
      <ChevronRight {...line(13)} />
      <Crumb>
        <span className="qbs-num">{number}</span>
      </Crumb>
      <span className="qbs-end" />
      {place > 0 && count > 1 && (
        <>
          <span className="qbs-num qbs-queue">{t("case.place", { place, count })}</span>
          <IconButton
            icon={ChevronUp}
            size={17}
            label={t("case.previous")}
            disabled={previous === null}
            onClick={() => previous?.()}
          />
          <IconButton
            icon={ChevronDown}
            size={17}
            label={t("case.next")}
            disabled={next === null}
            onClick={() => next?.()}
          />
        </>
      )}
      <span className="qbs-phone-only">{children}</span>
    </div>
  );
}

function CaseMore({
  incident,
  onHandOff,
}: Readonly<{ incident: IncidentDetail; onHandOff: () => void }>) {
  const { t } = useText();
  const { send, run } = useCaseOperations();
  const path = `${paths.incident(incident.id)}/severity`;
  return (
    <Menu
      label={t("case.more")}
      className="qbs-icon-btn"
      align="end"
      button={<Ellipsis {...line(17)} />}
    >
      {(close) => (
        <>
          <h3>{t("cause.severity")}</h3>
          {(["high", "normal", "low"] as const).map((severity) => (
            <MenuItem
              key={severity}
              checked={severity === incident.severity}
              onSelect={() => {
                close();
                void run(() => send("PUT", path, { severity }));
              }}
            >
              {t(`severity.${severity}`)}
            </MenuItem>
          ))}
          <hr />
          <MenuItem
            icon={<ArrowRight {...line(15)} />}
            onSelect={() => {
              close();
              onHandOff();
            }}
          >
            {t("handoff.open")}
          </MenuItem>
        </>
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
  const { send, run } = useCaseOperations();
  if (typeof opened === "object") {
    return (
      <CauseDialog
        title={opened.create}
        process={incident.process}
        action={t("cause.createAndUse")}
        onClose={onClose}
        onSaved={(cause) => {
          void run(() => send("PUT", `${paths.incident(incident.id)}/cause`, { cause }));
        }}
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

/** The data of the case, or the message as the person will get it. */
function CaseSide({
  incident,
  message,
  part,
  canWrite,
  isWide,
  onPart,
  onOpen,
  editor,
}: Readonly<{
  incident: IncidentDetail;
  message: MessageState;
  part: Part;
  canWrite: boolean;
  isWide: boolean;
  onPart: (part: Part) => void;
  onOpen: (opened: Opened) => void;
  editor: RefObject<MessageEditorHandle | null>;
}>) {
  const { t } = useText();
  const { notify } = useSupport();
  const go = useGo();
  const now = useNow();
  const [device, setDevice] = usePreference<Device>("device", ["phone", "computer"]);
  const [panel, setPanel] = useState<"data" | "preview">("data");
  const isPreview = canWrite && (isWide || panel === "preview" || part === "preview");
  const { channel, subject, body } = message.written;
  const { preview, isBroken } = usePreview(
    isPreview ? { channel, subject, body, incidents: [incident.id] } : null,
  );
  const contact = () => {
    onOpen("contact");
  };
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
          onContact={contact}
          onAsk={
            canWrite
              ? (key, label) => {
                  message.ask(key, t("composer.askFor", { name: label }));
                  onPart("reply");
                  notify({ text: t("notice.asked", { name: label }) });
                }
              : null
          }
          onInsert={
            canWrite
              ? (variable) => {
                  editor.current?.insertVariable(variable);
                }
              : null
          }
          onOpen={(other) => {
            go(`/incidents/${other.id}`);
          }}
        >
          <CaseSelects
            incident={incident}
            onResolve={() => {
              onOpen("resolve");
            }}
          />
        </SidePanel>
      )}
    </aside>
  );
}

function Case({ incident }: Readonly<{ incident: IncidentDetail }>) {
  const { t } = useText();
  const { channels } = useOptions();
  const now = useNow();
  const queue = useQueue(incident.id);
  const [wide, setWide] = usePreference("composer", ["normal", "wide"]);
  const [part, setPart] = useState<Part>("history");
  const [opened, setOpened] = useState<Opened | null>(null);
  const editor = useRef<MessageEditorHandle>(null);
  const message = useMessage(incident);
  const { status, name, number } = incident;
  const isOpen = status !== "resolved";
  const channel = channels.find(({ id }) => id === message.written.channel);
  const canWrite = isOpen && channel?.format === "email" && message.sentTo === null;
  const isWide = wide === "wide" && canWrite;
  const closing = (small: boolean) => (
    <ActionButton
      small={small}
      icon={isOpen ? Check : RotateCcw}
      onClick={() => {
        setOpened(isOpen ? "resolve" : "reopen");
      }}
    >
      {t(isOpen ? "action.resolve" : "action.reopen")}
    </ActionButton>
  );
  const parts: { id: Part; label: string }[] = [
    { id: "history", label: t("case.history") },
    { id: "reply", label: t(isOpen ? "case.reply" : "composer.note") },
    ...(canWrite ? [{ id: "preview" as const, label: t("preview.title") }] : []),
    { id: "data", label: t("case.data") },
  ];

  return (
    <>
      <header className="qbs-page-head">
        <CaseCrumbs number={number} queue={queue}>
          {closing(true)}
        </CaseCrumbs>
        <div className="qbs-title">
          <div>
            <h1>{name ?? incident.email ?? `#${String(number)}`}</h1>
            <DueText card={incident} now={now} />
          </div>
          <span className="qbs-end" />
          <span className="qbs-desk-only">
            <CaseSelects
              incident={incident}
              onResolve={() => {
                setOpened("resolve");
              }}
            />
            {isOpen && (
              <CaseMore
                incident={incident}
                onHandOff={() => {
                  setOpened("handoff");
                }}
              />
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
        <section className="qbs-main" aria-label={t("case.historyAndReply")}>
          <Timeline incident={incident} now={now} />
          <Composer
            incident={incident}
            message={message}
            editor={editor}
            isWide={isWide}
            onWide={(value) => {
              setWide(value ? "wide" : "normal");
            }}
            onContact={() => {
              setOpened("contact");
            }}
            onNext={queue.first}
          />
        </section>
        <CaseSide
          incident={incident}
          message={message}
          part={part}
          canWrite={canWrite}
          isWide={isWide}
          onPart={setPart}
          onOpen={setOpened}
          editor={editor}
        />
      </div>
      {opened && (
        <CaseDialogs
          incident={incident}
          opened={opened}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
    </>
  );
}

export function IncidentPage({ id }: Readonly<{ id: string }>) {
  const { t } = useText();
  const { data, error, mutate } = useIncident(id);
  // The composer of a closed case has only the notes, so it starts again.
  if (data) return <Case key={`${id}:${String(data.status === "resolved")}`} incident={data} />;
  if (!error)
    return <div className="qbs-loading" aria-busy="true" aria-label={t("board.loading")} />;
  const isGone = error.status === 404;
  return (
    <Empty
      icon={CloudOff}
      title={t(isGone ? "case.notFound" : "case.failed")}
      text={t(isGone ? "case.notFoundHint" : "board.failedHint")}
    >
      {isGone ? (
        <Go to="" className={buttonLook("secondary")}>
          {t("board.back")}
        </Go>
      ) : (
        <ActionButton onClick={() => void mutate()}>{t("action.retry")}</ActionButton>
      )}
    </Empty>
  );
}
