"use client";

import {
  ArrowRight,
  Check,
  ClockAlert,
  Footprints,
  Lock,
  MailX,
  Tag,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useOptions, useText } from "./context";
import { eventText } from "./event-text";
import { capital, clock, dayName, dayOffset, excerptOf, factValues, firstName } from "./format";
import { line, PlaceIcon } from "./icons";
import { Avatar, classes } from "./parts";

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
  const isFailed = event.type === "send_failed";
  const text = body ?? "";
  const state = isFailed ? t("event.notSent") : clock(i18n, at);
  const problem = isText(data.error) ? data.error : t("event.unknownError");
  return (
    <li className="qbs-event-card">
      <Avatar name={actorName ?? ""} small />
      <article className="qbs-mail" data-bad={isFailed || undefined}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => {
            setOpen(!isOpen);
          }}
        >
          <span className="qbs-mail-top">
            <b>{isText(data.subject) ? data.subject : t("event.message")}</b>
            <span className="qbs-mail-state">
              {isFailed ? <MailX {...line(14)} /> : <Check {...line(13)} />}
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

function Entry({ event, incident }: Readonly<{ event: IncidentEvent; incident: IncidentDetail }>) {
  const { i18n, t } = useText();
  const options = useOptions();
  const { type, actor, actorName, body, data, at } = event;
  if (type === "sent" || type === "send_failed") {
    const isPlain = options.channels.find(({ id }) => id === data.channel)?.format === "text";
    return isPlain && type === "sent" ? <Bubble event={event} /> : <Message event={event} />;
  }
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

/** Everything that happened in a case, oldest first. It opens at the end. */
export function Timeline({ incident, now }: Readonly<{ incident: IncidentDetail; now: Date }>) {
  const { i18n, t } = useText();
  const list = useRef<HTMLDivElement>(null);
  const { events } = incident;
  const last = events.at(-1)?.id;
  useEffect(() => {
    const element = list.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [last]);
  const isNewDay = (index: number) => {
    const [event, before] = [events[index], events[index - 1]];
    return (
      event !== undefined &&
      (!before || dayOffset(i18n, event.at, now) !== dayOffset(i18n, before.at, now))
    );
  };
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
            <li key={`day:${event.id}`} className={classes("qbs-event-day")}>
              {dayName(i18n, event.at, now)}
            </li>
          ),
          <Entry key={event.id} event={event} incident={incident} />,
        ])}
      </ol>
    </div>
  );
}
