"use client";

import {
  ArrowRight,
  Check,
  CircleHelp,
  ClockAlert,
  Footprints,
  Lock,
  MailX,
  Paperclip,
  Tag,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAction } from "./action";
import { download, paths } from "./api";
import { calling, useOptions, useSupport, useText } from "./context";
import { eventText } from "./event-text";
import { capital, clock, dayName, dayOffset, excerptOf, factValues, firstName } from "./format";
import { line, PlaceIcon } from "./icons";
import { Avatar } from "./parts";

import type { ReceivedData } from "../records";
import type { IncidentDetail, IncidentEvent } from "../schemas";

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const icons: Partial<Record<IncidentEvent["type"], LucideIcon>> = {
  opened: ClockAlert,
  detected: Tag,
  step: Footprints,
  past: Footprints,
  resolved: Check,
  deadline_missed: ClockAlert,
  handoff: ArrowRight,
};

function Message({ event }: Readonly<{ event: IncidentEvent }>) {
  const { i18n, t } = useText();
  const [isOpen, setOpen] = useState(false);
  const { data, body, actorName, at } = event;
  const isUnknown = data.unknown === true;
  const isFailed = event.type === "send_failed" && !isUnknown;
  const text = body ?? "";
  const time = clock(i18n, at);
  const [Icon, state] = ((): [LucideIcon, string] => {
    if (isUnknown) return [CircleHelp, t("event.unconfirmedAt", { time })];
    return isFailed ? [MailX, t("event.notSentAt", { time })] : [Check, time];
  })();
  const problem = isText(data.error) ? data.error : t("event.unknownError");
  return (
    <li className="qbs-event-card">
      <Avatar name={actorName ?? ""} small />
      <article className="qbs-mail" data-bad={isFailed || undefined}>
        <button type="button" aria-expanded={isOpen} onClick={calling(setOpen, !isOpen)}>
          <span className="qbs-mail-top">
            <b>{isText(data.subject) ? data.subject : t("composer.body")}</b>
            <span className="qbs-mail-state">
              <Icon {...line(14)} />
              {state}
            </span>
          </span>
          <span className="qbs-mail-text">{isFailed ? problem : excerptOf(text)}</span>
          {isText(data.redirectedTo) && (
            <span className="qbs-mail-text">
              {t("event.redirected", { address: data.redirectedTo })}
            </span>
          )}
        </button>
        {isOpen && <div className="qbs-mail-body">{text}</div>}
      </article>
    </li>
  );
}

function Bubble({ event }: Readonly<{ event: IncidentEvent }>) {
  const { i18n } = useText();
  return (
    <li className="qbs-bubble-row">
      <div>
        <p>{event.body}</p>
        <span className="qbs-num">
          {[event.actorName, clock(i18n, event.at)].filter(Boolean).join(", ")}
        </span>
      </div>
    </li>
  );
}

function ReceivedFiles({
  incident,
  files,
}: Readonly<{ incident: string; files: ReceivedData["files"] }>) {
  const { t } = useText();
  const { api } = useSupport();
  const { run, isBusy } = useAction();
  return files.map(({ name, file }, index) =>
    file ? (
      <button
        key={file}
        type="button"
        className="qbs-link"
        disabled={isBusy}
        title={t("received.download", { name })}
        onClick={() => void run(() => download(api, paths.file(incident, file), name))}
      >
        <Paperclip {...line(13)} />
        <span className="qbs-cut">{name}</span>
      </button>
    ) : (
      <span key={`${String(index)}:${name}`}>{t("received.notKept", { name })}</span>
    ),
  );
}

/** An email the person sent: always as text, never its HTML. */
function Received({ event, incident }: Readonly<{ event: IncidentEvent; incident: string }>) {
  const { i18n, t } = useText();
  const { channels } = useOptions();
  const { quoted, cut, from, unconfirmed, automatic, files, moreFiles, channel } =
    event.data as unknown as ReceivedData;
  const label = channels.find(({ id }) => id === channel)?.label;
  return (
    <li className="qbs-bubble-row" data-from="person" data-quiet={automatic}>
      <div>
        {(event.body ?? !quoted) && <p>{event.body ?? <i>{t("received.empty")}</i>}</p>}
        <ReceivedFiles incident={incident} files={files} />
        {moreFiles && <span>{t("received.moreFiles", { count: moreFiles })}</span>}
        {quoted && (
          <details open={event.body === null}>
            <summary>{t("received.rest")}</summary>
            <p>{quoted}</p>
          </details>
        )}
        {cut && <span>{t("received.cut")}</span>}
        {automatic && <span>{t("received.automatic")}</span>}
        {from !== undefined && (
          <span>{t("received.other", { address: from || t("fact.unknown") })}</span>
        )}
        {unconfirmed && <span>{t("received.unconfirmed")}</span>}
        <span className="qbs-num">{[i18n.text(label), clock(i18n, event.at)].join(", ")}</span>
      </div>
    </li>
  );
}

function Entry({ event, incident }: Readonly<{ event: IncidentEvent; incident: IncidentDetail }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const { type, actor, actorName, body, data, at } = event;
  if (type === "sent" || type === "send_failed") {
    const isPlain = options.channels.find(({ id }) => id === data.channel)?.format === "text";
    return isPlain && type === "sent" ? <Bubble event={event} /> : <Message event={event} />;
  }
  if (type === "received") return <Received event={event} incident={incident.id} />;
  if (type === "note") {
    return (
      <li className="qbs-event-card">
        <Avatar name={actorName ?? ""} small />
        <div className="qbs-note">
          <p>{body}</p>
          <span>
            <Lock {...line(12)} />
            {t("event.note", { time: clock(i18n, at) })}
          </span>
        </div>
      </li>
    );
  }
  const Icon = icons[type] ?? UserRound;
  const place = factValues(i18n, options, incident.facts).find(({ icon }) => icon)?.icon;
  const isSentence = type === "deadline_missed";
  const people = {
    staff: actorName ?? "",
    customer: firstName(incident.name) || t("actor.customer"),
    system: capital(i18n.text(options.detector)),
    agent: t("actor.agent"),
  };
  const who = isSentence ? "" : people[actor];
  return (
    <li className="qbs-event" data-tone={isSentence ? "bad" : undefined}>
      {actor === "staff" ? (
        <Avatar name={actorName ?? ""} small />
      ) : (
        <span className="qbs-event-icon">
          {actor === "customer" && place ? <PlaceIcon name={place} /> : <Icon {...line(14)} />}
        </span>
      )}
      <p>
        <b>{who}</b> {eventText(i18n, options, incident.process, event)}
        {body && <span className="qbs-event-body">{body}</span>}
      </p>
      <time className="qbs-num" dateTime={at}>
        {clock(i18n, at)}
      </time>
    </li>
  );
}

export function Timeline({ incident, now }: Readonly<{ incident: IncidentDetail; now: Date }>) {
  const { i18n, t } = useText();
  const list = useRef<HTMLDivElement>(null);
  const { events } = incident;
  const last = events.at(-1)?.id;
  useEffect(() => {
    const element = list.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [last]);
  const days = events.map(({ at }) => dayOffset(i18n, at, now));
  const isOlder = days.some((day) => day < 0);
  const isNewDay = (index: number) => isOlder && days[index] !== days[index - 1];
  return (
    <div
      ref={list}
      className="qbs-history"
      tabIndex={0} // NOSONAR: a scrolling area takes keyboard focus
      role="region"
      aria-label={t("case.history")}
    >
      <ol>
        {events.map((event, index) => [
          isNewDay(index) && (
            <li key={`day:${event.id}`} className="qbs-event-day">
              {dayName(i18n, event.at, now)}
            </li>
          ),
          <Entry key={event.id} event={event} incident={incident} />,
        ])}
      </ol>
    </div>
  );
}
