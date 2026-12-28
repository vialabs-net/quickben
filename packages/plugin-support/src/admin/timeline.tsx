"use client";

import {
  ArrowRight,
  Check,
  CircleHelp,
  ClockAlert,
  Download,
  Footprints,
  Lock,
  Mail,
  MailOpen,
  MailQuestionMark,
  MailX,
  Tag,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import { useAction } from "./action";
import { download, paths, readFile } from "./api";
import { calling, useOptions, useSupport, useText } from "./context";
import { eventText } from "./event-text";
import {
  capital,
  clock,
  dayName,
  dayOffset,
  excerptOf,
  factValues,
  firstName,
  isOnlyQuote,
  moment,
} from "./format";
import { line, PlaceIcon } from "./icons";
import { Avatar } from "./parts";

import type { Opened, ReceivedData } from "../records";
import type { IncidentDetail, IncidentEvent } from "../schemas";
import type { Api } from "./api";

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

/** Whether the person opened an email that has the pixel. An answer already says it. */
function useOpening(event: IncidentEvent, events: IncidentDetail["events"]) {
  const { i18n, t } = useText();
  const opened = event.data.opened as Opened | undefined;
  if (!opened) return null;
  if (opened.at) {
    const when = moment(i18n, opened.at, new Date());
    return { icon: MailOpen, text: t("event.mailOpened", { when }) };
  }
  const isAnswer = ({ type, at, data }: IncidentEvent) =>
    type === "received" &&
    at > event.at &&
    data.channel === event.data.channel &&
    data.automatic !== true;
  if (events.some(isAnswer)) return null;
  return opened.hidden
    ? { icon: MailQuestionMark, text: t("event.mailHidden"), hint: t("event.mailHiddenHint") }
    : { icon: Mail, text: t("event.mailUnopened"), hint: t("event.mailUnopenedHint") };
}

function Message({
  event,
  events,
}: Readonly<{ event: IncidentEvent; events: IncidentDetail["events"] }>) {
  const { i18n, t } = useText();
  const [isOpen, setOpen] = useState(false);
  const opening = useOpening(event, events);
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
          {opening && (
            <span className="qbs-mail-state" data-done={!opening.hint} title={opening.hint}>
              <opening.icon {...line(14)} />
              {opening.text}
            </span>
          )}
        </button>
        {isOpen && (
          <div className="qbs-mail-body">
            {text}
            {opening?.hint && <p>{opening.hint}</p>}
          </div>
        )}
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

const isPhoto = (name: string) => /\.(?:jpe?g|png|webp|gif)$/i.test(name);
const isSound = (name: string) => /\.(?:ogg|opus|m4a|mp3|aac|wav)$/i.test(name);
const isVideo = (name: string) => /\.(?:mp4|m4v|mov|webm|3gp)$/i.test(name);
/** What every browser shows. The server decides the type from the content of the file. */
const photoTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type Read = (api: Api, path: string, signal: AbortSignal) => Promise<Blob>;

const readPhoto: Read = async (api, path, signal) => {
  const photo = await readFile(api, path, signal);
  if (!photoTypes.has(photo.type)) throw new TypeError(`Not a photo: ${photo.type}`);
  // It fails with a damaged file. An `img` would show the part that arrived, and gray.
  (await createImageBitmap(photo)).close();
  return photo;
};

const readRecording: Read = async (api, path, signal) => {
  const recording = await readFile(api, path, signal);
  if (!/^(?:audio|video)\//.test(recording.type)) {
    throw new TypeError(`Not a recording: ${recording.type}`);
  }
  return recording;
};

/** The address of a file in memory, read when its place comes into view. `null`: it has none. */
function useFile(place: RefObject<Element | null>, path: string, read: Read) {
  const { api } = useSupport();
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (!place.current) return;
    const reading = new AbortController();
    let kept = "";
    const show = async () => {
      const file = await read(api, path, reading.signal).catch(() => null);
      if (reading.signal.aborted) return;
      if (file) kept = URL.createObjectURL(file);
      setUrl(kept || null);
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      observer.disconnect();
      void show();
    });
    observer.observe(place.current);
    return () => {
      observer.disconnect();
      reading.abort();
      URL.revokeObjectURL(kept);
    };
  }, [api, path, place, read]);
  return [url, setUrl] as const;
}

function Photo({ name, path }: Readonly<{ name: string; path: string }>) {
  const { t } = useText();
  const place = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useFile(place, path, readPhoto);
  const [isLarge, setLarge] = useState<boolean>();
  useEffect(() => {
    if (isLarge !== undefined) place.current?.scrollIntoView({ block: "nearest" });
  }, [isLarge]);
  if (url === null) return null;
  return (
    <div ref={place} className="qbs-photo">
      {url ? (
        <input
          type="image" // A button with the shape of the photo.
          src={url}
          alt={t("received.enlarge", { name })}
          aria-pressed={isLarge === true}
          onClick={calling(setLarge, !isLarge)}
          onErrorCapture={calling(setUrl, null)} // When the page does not allow `blob:` images.
        />
      ) : (
        <span className="qbs-bone" />
      )}
    </div>
  );
}

/** A voice note, or the video of a screen. */
function Recording({ name, path }: Readonly<{ name: string; path: string }>) {
  const { t } = useText();
  const place = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useFile(place, path, readRecording);
  if (url === null) return null;
  const Player = isVideo(name) ? "video" : "audio";
  return (
    <div ref={place} className="qbs-player" data-type={Player}>
      {url ? (
        <Player
          controls
          src={url}
          aria-label={t("received.play", { name })}
          onError={calling(setUrl, null)} // When the browser does not play it: it can be downloaded.
        />
      ) : (
        <span className="qbs-bone" />
      )}
    </div>
  );
}

function ReceivedFile({ name, path }: Readonly<{ name: string; path: string }>) {
  const { t } = useText();
  const { api } = useSupport();
  const { run, isBusy } = useAction();
  return (
    <>
      {isPhoto(name) && <Photo name={name} path={path} />}
      {(isSound(name) || isVideo(name)) && <Recording name={name} path={path} />}
      <button
        type="button"
        className="qbs-link"
        disabled={isBusy}
        title={t("received.download", { name })}
        onClick={() => void run(() => download(api, path, name))}
      >
        <Download {...line(13)} />
        <span className="qbs-cut">{name}</span>
      </button>
    </>
  );
}

/** What the person sent: always as text, never the HTML of an email. */
function Received({ event, incident }: Readonly<{ event: IncidentEvent; incident: string }>) {
  const { i18n, t } = useText();
  const { channels } = useOptions();
  const { quoted, cut, from, unconfirmed, automatic, files, moreFiles, ...data } =
    event.data as unknown as ReceivedData;
  const channel = channels.find(({ id }) => id === data.channel);
  const other = channel?.format === "text" ? "received.otherPhone" : "received.other";
  const isQuote = quoted !== undefined && isOnlyQuote(quoted);
  const isEmpty = event.body === null && files.length === 0 && (!quoted || isQuote);
  return (
    <li className="qbs-bubble-row" data-from="person" data-quiet={automatic}>
      <div>
        {event.body && <p>{event.body}</p>}
        {isEmpty && (
          <p>
            <i>{t("received.empty")}</i>
          </p>
        )}
        {files.map(({ name, file }, index) =>
          file ? (
            <ReceivedFile key={file} name={name} path={paths.file(incident, file)} />
          ) : (
            <span key={`${String(index)}:${name}`}>{t("received.notKept", { name })}</span>
          ),
        )}
        {moreFiles && <span>{t("received.moreFiles", { count: moreFiles })}</span>}
        {quoted && (
          <details open={event.body === null && !isQuote}>
            <summary>{t(isQuote ? "received.quote" : "received.rest")}</summary>
            <p>{quoted}</p>
          </details>
        )}
        {cut && <span>{t("received.cut")}</span>}
        {automatic && <span>{t("received.automatic")}</span>}
        {from !== undefined && <span>{t(other, { address: from || t("fact.unknown") })}</span>}
        {unconfirmed && <span>{t("received.unconfirmed")}</span>}
        <span className="qbs-num">
          {[i18n.text(channel?.label), clock(i18n, event.at)].join(", ")}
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
    return isPlain && type === "sent" ? (
      <Bubble event={event} />
    ) : (
      <Message event={event} events={incident.events} />
    );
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
  const { events } = incident;
  const days = events.map(({ at }) => dayOffset(i18n, at, now));
  const isOlder = days.some((day) => day < 0);
  const isNewDay = (index: number) => isOlder && days[index] !== days[index - 1];
  return (
    <div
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
