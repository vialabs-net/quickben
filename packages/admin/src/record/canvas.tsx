"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useAdminI18n } from "../i18n/context";
import { cn } from "../ui/cn";

import type { RecordStatus } from "./types";
import type { CSSProperties, ReactNode } from "react";

/** `--_qb-gutter` in record.css. */
const gutter = 72;

/** A line from the stage to one element of the canvas. */
export interface RecordWire {
  /** The `wire` of the {@link RecordCard} or {@link RecordGroup} it ends at. */
  id: string;
  status?: RecordStatus;
  selected?: boolean;
}

interface Geometry {
  height: number;
  /** From the middle of the stage to the gutter: the lines start behind the stage. */
  reach: number;
  ends: Readonly<Record<string, number>>;
}

const sameGeometry = (a: Geometry, b: Geometry) =>
  a.height === b.height &&
  a.reach === b.reach &&
  Object.keys(a.ends).length === Object.keys(b.ends).length &&
  Object.entries(b.ends).every(([id, y]) => a.ends[id] === y);

function measure(column: HTMLElement): Geometry {
  const box = column.getBoundingClientRect();
  const canvas = column.parentElement?.getBoundingClientRect() ?? box;
  const ends: Record<string, number> = {};
  for (const target of column.querySelectorAll<HTMLElement>("[data-wire]")) {
    const rect = target.getBoundingClientRect();
    ends[target.dataset.wire ?? ""] = Math.round(rect.top - box.top + rect.height / 2);
  }
  return {
    height: Math.round(box.height),
    reach: Math.round((box.left - canvas.left - gutter) / 2),
    ends,
  };
}

/** Props of {@link RecordCanvas}. */
export interface RecordCanvasProps {
  /** The record itself: a picture, a card. */
  stage: ReactNode;
  wires: readonly RecordWire[];
  /** Which side gets the free width. Default `stage`. */
  emphasis?: "stage" | "relations";
  /** Shown in place of the relations: loading, no access, or nothing to show. */
  message?: ReactNode;
  /** Small text at the bottom: where the pictures come from. */
  caption?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** The record and, wired to it, what it is related to. In a narrow space, one under the other. */
export function RecordCanvas({
  stage,
  wires,
  emphasis = "stage",
  message,
  caption,
  children,
  className,
}: Readonly<RecordCanvasProps>) {
  const column = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<Geometry>({ height: 0, reach: 0, ends: {} });
  const update = useCallback(() => {
    if (!column.current) return;
    const next = measure(column.current);
    setGeometry((current) => (sameGeometry(current, next) ? current : next));
  }, []);
  // Every render: any of the targets may have moved.
  useLayoutEffect(update);
  const ids = wires.map((wire) => wire.id).join(" ");
  useEffect(() => {
    if (!column.current) return;
    const observer = new ResizeObserver(update);
    for (const target of [column.current, ...column.current.querySelectorAll("[data-wire]")])
      observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [update, ids]);

  const start = geometry.height / 2;
  const drawn = wires.filter((wire) => geometry.ends[wire.id] !== undefined);
  return (
    <div className={cn("qb-record-canvas", className)} data-emphasis={emphasis}>
      <div className="qb-record-stage">{stage}</div>
      <div className="qb-record-gutter" aria-hidden>
        <svg
          width={gutter}
          height={geometry.height}
          viewBox={`0 0 ${String(gutter)} ${String(geometry.height)}`}
        >
          {drawn.length > 0 ? <path d={`M${String(-geometry.reach)} ${String(start)}H0`} /> : null}
          {drawn.map((wire) => {
            const [y, middle] = [String(geometry.ends[wire.id]), String(gutter / 2)];
            return (
              <path
                key={wire.id}
                d={`M0 ${String(start)}C${middle} ${String(start)} ${middle} ${y} ${String(gutter)} ${y}`}
                data-status={wire.status}
                data-selected={wire.selected}
              />
            );
          })}
        </svg>
      </div>
      <div ref={column} className="qb-record-relations">
        {message ? <p className="qb-record-message">{message}</p> : children}
      </div>
      {caption ? <p className="qb-record-caption">{caption}</p> : null}
    </div>
  );
}

/** The record as a card, for the stage of a {@link RecordCanvas} without a picture to show. */
export function RecordSubject({
  mark,
  title,
  children,
}: Readonly<{
  /** An avatar, an icon. */
  mark?: ReactNode;
  title: ReactNode;
  /** What the canvas shows of it, in a line or two. */
  children?: ReactNode;
}>) {
  return (
    <div className="qb-record-subject">
      {mark}
      <strong>{title}</strong>
      {children}
    </div>
  );
}

/** Props of {@link RecordGroup}. */
export interface RecordGroupProps {
  label: string;
  /** After the label: how many there are, since when. */
  detail?: ReactNode;
  /** Any CSS color. With it, the group has a colored edge. */
  color?: string;
  /** Lets a {@link RecordWire} end at the group instead of at each card. */
  wire?: string;
  children: ReactNode;
  className?: string;
}

/** Relations of one kind, under their name. */
export function RecordGroup({
  label,
  detail,
  color,
  wire,
  children,
  className,
}: Readonly<RecordGroupProps>) {
  return (
    <section
      aria-label={label}
      className={cn("qb-record-group", className)}
      data-wire={wire}
      data-edge={color ? true : undefined}
      style={{ "--qb-record-color": color } as CSSProperties}
    >
      <h3>
        {label}
        {detail ? <small>{detail}</small> : null}
      </h3>
      {children}
    </section>
  );
}

/** How {@link RecordTiles} are laid out, from one large picture to rows with a small one. */
export type RecordTilesSize = "lg" | "md" | "sm" | "row";

/** {@link RecordCard}s with a picture, side by side: as many as fit. */
export function RecordTiles({
  size = "sm",
  children,
}: Readonly<{ size?: RecordTilesSize; children: ReactNode }>) {
  return (
    <div className="qb-record-tiles" data-size={size}>
      {children}
    </div>
  );
}

/** Props of {@link RecordCard}. */
export interface RecordCardProps {
  title: ReactNode;
  /** Tooltip of the title, for names that may be cut. */
  hint?: string;
  /** Over the title: the role. */
  kicker?: ReactNode;
  /** At the end of the kicker: since when. The status takes its place until it is confirmed. */
  note?: ReactNode;
  /** A picture, before the text. */
  media?: ReactNode;
  /** Under the title. */
  footer?: ReactNode;
  color?: string;
  status?: RecordStatus;
  selected?: boolean;
  /** Lets a {@link RecordWire} end at this card. */
  wire?: string;
  onSelect: () => void;
  className?: string;
}

/** One relation of the canvas. Selecting it shows its detail in the inspector. */
export function RecordCard({
  title,
  hint,
  kicker,
  note,
  media,
  footer,
  color,
  status = "confirmed",
  selected = false,
  wire,
  onSelect,
  className,
}: Readonly<RecordCardProps>) {
  const i18n = useAdminI18n();
  const pending = status === "confirmed" ? null : <em>{i18n.t(`record.${status}`)}</em>;
  const end = pending ?? (note ? <small>{note}</small> : null);
  return (
    <button
      type="button"
      className={cn("qb-record-card", className)}
      data-wire={wire}
      data-status={status}
      data-edge={color ? true : undefined}
      aria-pressed={selected}
      style={{ "--qb-record-color": color } as CSSProperties}
      onClick={onSelect}
    >
      {media ? <span className="qb-record-card-media">{media}</span> : null}
      {kicker || end ? (
        <span className="qb-record-card-kicker">
          {kicker}
          {end}
        </span>
      ) : null}
      <strong title={hint}>{title}</strong>
      {footer ? <span className="qb-record-card-footer">{footer}</span> : null}
    </button>
  );
}
