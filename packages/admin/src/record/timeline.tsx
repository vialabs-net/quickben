"use client";

import { utcTicks } from "d3-time";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAdminI18n } from "../i18n/context";

import { addDays, dayEnd, dayOf, daysBetween, phaseAt, timeOf } from "./days";
import { dayLabel } from "./labels";

import type { AdminI18n } from "../i18n/translator";
import type { Period } from "./days";
import type { RecordStatus } from "./types";
import type { CSSProperties, ReactNode } from "react";

/** A period of a lane. */
export interface TimelineRow extends Period {
  id: string;
  label: string;
  /** What the label column shows. Default: `label`. */
  content?: ReactNode;
  /** Tooltip: the period in words. */
  hint?: string;
  status?: RecordStatus;
}

/** How many periods were in force from `day` on. */
export interface TimelineTotal {
  day: string;
  total: number;
}

/** Periods of one kind. */
export interface TimelineLane {
  id: string;
  label: string;
  /** Any CSS color. */
  color?: string;
  rows?: readonly TimelineRow[];
  /** In place of `rows` when there are too many to draw. In order, one per day of change. */
  totals?: readonly TimelineTotal[];
  /** Says a total: `309 vehicles`. Default: the number. */
  totalLabel?: (total: number) => string;
}

/** The look of the markers of one kind, and its name in the legend. */
export interface TimelineMarkerKind {
  label: string;
  /** Any CSS color. Default: the accent. */
  color?: string;
  shape?: "circle" | "square" | "diamond" | "bar";
}

/** Something that happened on a date. */
export interface TimelineMarker {
  id: string;
  at: string;
  label: string;
  /** A key of `markerKinds`. */
  kind: string;
  href?: string;
  onOpen?: () => void;
}

type Domain = readonly [start: number, end: number];

/** From the first dated fact to the end of today; the last year when nothing is dated. */
function domainOf(
  lanes: readonly TimelineLane[],
  markers: readonly TimelineMarker[],
  end: number,
  timeZone: string,
): Domain {
  const dates = [
    ...lanes.flatMap((lane) => [
      ...(lane.rows ?? []).flatMap((row) => [row.from, row.to]),
      lane.totals?.[0]?.day,
    ]),
    ...markers.map((marker) => marker.at),
  ];
  const known = dates
    .filter((value): value is string => Boolean(value))
    .map((value) => timeOf(value, timeZone))
    .filter((time) => Number.isFinite(time) && time < end);
  const day = 86_400_000;
  const first = known.reduce((least, time) => Math.min(least, time), end - 30 * day);
  const span = known.length > 0 ? end - first : 365 * day;
  return [end - span * 1.04, end];
}

/** Position of a moment, 0 to 100. */
function position([start, end]: Domain, time: number): number {
  return Math.min(100, Math.max(0, ((time - start) / (end - start)) * 100));
}

const percent = (value: number) => `${String(value)}%`;

interface Tick {
  left: number;
  label: string;
}

/** Years by number and the months between them by name; days when the scale is that short. */
function ticksOf(domain: Domain, { locale, timeZone }: AdminI18n): Tick[] {
  const [start, end] = domain;
  const ticks = utcTicks(new Date(start), new Date(end), 5)
    .map((tick) => ({ tick, time: timeOf(tick.toISOString().slice(0, 10), timeZone) }))
    .filter(({ time }) => time >= start && time <= end);
  const daily = ticks.some(({ tick }) => tick.getUTCDate() !== 1);
  const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return ticks.map(({ tick, time }, index) => {
    const year = String(tick.getUTCFullYear());
    let label = month.format(tick);
    if (daily) label = date.format(tick);
    else if (tick.getUTCMonth() === 0) label = year;
    else if (index === 0) label += ` ${year}`;
    return { left: position(domain, time), label: label.replaceAll(".", "") };
  });
}

function Row({
  row,
  domain,
  cut,
  selected,
  timeZone,
  onSelect,
}: Readonly<{
  row: TimelineRow;
  domain: Domain;
  cut: string;
  selected: boolean;
  timeZone: string;
  onSelect: ((id: string) => void) | undefined;
}>) {
  const left = row.from ? position(domain, timeOf(row.from, timeZone)) : 0;
  const right = row.to ? position(domain, timeOf(row.to, timeZone)) : 100;
  const select = () => {
    onSelect?.(row.id);
  };
  return (
    <div
      className="qb-record-row"
      data-status={row.status}
      data-phase={phaseAt(row, cut, timeZone)}
      data-selected={selected}
    >
      <button
        type="button"
        className="qb-record-row-name"
        aria-pressed={selected}
        aria-label={row.content ? row.label : undefined}
        title={row.hint}
        onClick={select}
      >
        {row.content ?? row.label}
      </button>
      <div className="qb-record-track">
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className="qb-record-bar"
          data-open-start={!row.from}
          data-open-end={!row.to}
          style={{ left: percent(left), width: percent(Math.max(0, right - left)) }}
          onClick={select}
        />
      </div>
    </div>
  );
}

/** Totals over time as steps, drawn in a box of 100 × 100 that stretches to the track. */
function Totals({
  totals,
  label,
  domain: [start, end],
  cut,
}: Readonly<{
  totals: readonly TimelineTotal[];
  label: TimelineLane["totalLabel"];
  domain: Domain;
  cut: string;
}>) {
  const { locale, timeZone } = useAdminI18n();
  // There can be thousands of days, and the date changes many times while it is dragged.
  const line = useMemo(() => {
    const steps = totals
      .map(({ day, total }) => ({ time: timeOf(day, timeZone), total }))
      .filter(({ time }) => time < end);
    const top = steps.reduce((most, { total }) => Math.max(most, total), 1);
    const path = steps.map(({ time, total }) => {
      const [x, y] = [position([start, end], time), 100 - (total / top) * 100];
      return `H${String(x)}V${String(y)}`;
    });
    return `M0 100${path.join("")}`;
  }, [totals, timeZone, start, end]);
  const now = totals.findLast((entry) => entry.day <= cut)?.total ?? 0;
  const text = label?.(now) ?? new Intl.NumberFormat(locale).format(now);
  return (
    <div className="qb-record-row qb-record-totals">
      <strong className="qb-record-row-name">{text}</strong>
      <div className="qb-record-track">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <path d={`${line}H100V100Z`} />
          <path d={`${line}H100`} />
        </svg>
      </div>
    </div>
  );
}

/** From one marker to the next on the same level: a part of the scale, at least their width. */
const markerGap = 2;
const markerWidth = 12;

interface PlacedMarker {
  marker: TimelineMarker;
  left: number;
  level: number;
}

/** The markers in order. Those that would cover each other go one over the other. */
function placeMarkers(
  markers: readonly TimelineMarker[],
  domain: Domain,
  gap: number,
  timeZone: string,
) {
  const ends: number[] = [];
  const placed = markers
    .map((marker) => ({ marker, left: position(domain, timeOf(marker.at, timeZone)) }))
    .sort((a, b) => a.left - b.left)
    .map(({ marker, left }): PlacedMarker => {
      const free = ends.findIndex((end) => left - end >= gap);
      const level = free === -1 ? ends.length : free;
      ends[level] = left;
      return { marker, left, level };
    });
  return { placed, levels: ends.length };
}

function Marker({
  placed: { marker, left, level },
  levels,
  kind,
}: Readonly<{ placed: PlacedMarker; levels: number; kind: TimelineMarkerKind | undefined }>) {
  const props = {
    className: "qb-record-marker",
    "data-shape": kind?.shape ?? "circle",
    title: marker.label,
    "aria-label": marker.label,
    style: {
      left: percent(left),
      top: percent(((level + 0.5) / levels) * 100),
      "--qb-record-color": kind?.color,
    } as CSSProperties,
  };
  if (marker.href) return <Link href={marker.href} {...props} />;
  return <button type="button" onClick={marker.onOpen} {...props} />;
}

function Markers({
  label,
  markers,
  kinds,
  domain,
}: Readonly<{
  label: string;
  markers: readonly TimelineMarker[];
  kinds: Readonly<Record<string, TimelineMarkerKind>>;
  domain: Domain;
}>) {
  const { timeZone } = useAdminI18n();
  const track = useRef<HTMLDivElement>(null);
  const [gap, setGap] = useState(markerGap);
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth || Infinity;
      setGap(Math.max(markerGap, (markerWidth / width) * 100));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  const { placed, levels } = placeMarkers(markers, domain, gap, timeZone);
  return (
    <div
      className="qb-record-row qb-record-markers"
      style={{ "--_qb-levels": levels } as CSSProperties}
    >
      <span className="qb-record-row-name">{label}</span>
      <div ref={track} className="qb-record-track">
        {placed.map((entry) => (
          <Marker
            key={entry.marker.id}
            placed={entry}
            levels={levels}
            kind={kinds[entry.marker.kind]}
          />
        ))}
      </div>
    </div>
  );
}

function Legend({
  kinds,
  statuses,
  i18n,
}: Readonly<{
  kinds: readonly TimelineMarkerKind[];
  statuses: ReadonlySet<RecordStatus | undefined>;
  i18n: AdminI18n;
}>) {
  if (kinds.length === 0 && statuses.size < 2) return null;
  return (
    <ul className="qb-record-legend">
      {(["proposed", "disputed"] as const)
        .filter((status) => statuses.has(status))
        .map((status) => (
          <li key={status}>
            <i data-sample={status} />
            {i18n.t(`record.${status}`)}
          </li>
        ))}
      {kinds.map((kind) => (
        <li key={kind.label}>
          <i
            className="qb-record-marker"
            data-shape={kind.shape ?? "circle"}
            style={{ "--qb-record-color": kind.color } as CSSProperties}
          />
          {kind.label}
        </li>
      ))}
    </ul>
  );
}

/** Props of {@link RecordTimeline}. */
export interface RecordTimelineProps {
  title: string;
  lanes: readonly TimelineLane[];
  markers?: readonly TimelineMarker[];
  /** The kinds of the markers, by key. */
  markerKinds?: Readonly<Record<string, TimelineMarkerKind>>;
  /** Name of the row of markers. */
  markersLabel?: string;
  /** The day the canvas shows, `YYYY-MM-DD`. */
  cut: string;
  /** The last day of the scale, `YYYY-MM-DD`. */
  today: string;
  /** Called while the person drags the cut date. */
  onCut: (day: string) => void;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
}

/** Every relation on one time scale, with the cut date that the canvas shows. */
export function RecordTimeline({
  title,
  lanes,
  markers = [],
  markerKinds = {},
  markersLabel,
  cut,
  today,
  onCut,
  selectedId = null,
  onSelect,
}: Readonly<RecordTimelineProps>) {
  const i18n = useAdminI18n();
  const { timeZone } = i18n;
  const domain = domainOf(lanes, markers, dayEnd(today, timeZone), timeZone);
  const firstDay = dayOf(domain[0], timeZone);
  const lastStep = Math.max(1, daysBetween(firstDay, today));
  const cutAt = position(domain, dayEnd(cut, timeZone));
  let align = "center";
  if (cutAt > 90) align = "end";
  if (cutAt < 10) align = "start";
  const ticks = ticksOf(domain, i18n);
  const used = Object.keys(markerKinds).filter((key) =>
    markers.some((marker) => marker.kind === key),
  );
  const statuses = new Set(lanes.flatMap((lane) => (lane.rows ?? []).map((row) => row.status)));
  return (
    <div className="qb-record-timeline" style={{ "--_qb-cut": percent(cutAt) } as CSSProperties}>
      <div className="qb-record-plot">
        <div className="qb-record-grid" aria-hidden>
          {ticks.map((tick) => (
            <i key={tick.left} style={{ left: percent(tick.left) }} />
          ))}
          <b />
        </div>
        <div className="qb-record-axis">
          <h3>{title}</h3>
          <div className="qb-record-track">
            {ticks.map((tick) => (
              <span key={tick.left} className="qb-record-tick" style={{ left: percent(tick.left) }}>
                {tick.label}
              </span>
            ))}
            <input
              type="range"
              aria-label={i18n.t("record.cut")}
              aria-valuetext={dayLabel(cut, i18n)}
              min={0}
              max={lastStep}
              value={Math.min(lastStep, Math.max(0, daysBetween(firstDay, cut)))}
              onChange={(event) => {
                onCut(addDays(firstDay, Number(event.target.value)));
              }}
            />
            <output data-align={align}>
              {cut === today ? i18n.t("record.today") : dayLabel(cut, i18n)}
            </output>
          </div>
        </div>
        {lanes.map((lane) => (
          <div
            key={lane.id}
            className="qb-record-lane"
            style={{ "--qb-record-color": lane.color } as CSSProperties}
          >
            <p className="qb-record-role">
              <i />
              {lane.label}
            </p>
            {lane.totals ? (
              <Totals totals={lane.totals} label={lane.totalLabel} domain={domain} cut={cut} />
            ) : null}
            {lane.rows?.map((row) => (
              <Row
                key={row.id}
                row={row}
                domain={domain}
                cut={cut}
                selected={row.id === selectedId}
                timeZone={timeZone}
                onSelect={onSelect}
              />
            ))}
          </div>
        ))}
        {markers.length > 0 ? (
          <Markers
            label={markersLabel ?? i18n.t("record.markers")}
            markers={markers}
            kinds={markerKinds}
            domain={domain}
          />
        ) : null}
      </div>
      <Legend
        kinds={used.flatMap((key) => markerKinds[key] ?? [])}
        statuses={statuses}
        i18n={i18n}
      />
    </div>
  );
}
