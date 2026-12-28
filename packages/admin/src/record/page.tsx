"use client";

import Link from "next/link";
import { useEffect, useId, useImperativeHandle, useRef } from "react";

import { useAdminI18n } from "../i18n/context";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardBody, CardHeader } from "../ui/card";
import { cn } from "../ui/cn";
import { isEmpty } from "../ui/empty";
import { Input } from "../ui/input";

import { isDay } from "./days";
import { bringIntoView, useStartAt, useSteadyTimeline } from "./motion";

import type { BadgeTone } from "../ui/badge";
import type { KeyboardEvent, ReactNode, Ref } from "react";

/** The page of one record: header, board and tabs. It is a `.qb-root`. */
export function RecordPage({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  return <article className={cn("qb-root qb-record", className)}>{children}</article>;
}

/** Props of {@link RecordHeader}. */
export interface RecordHeaderProps {
  back?: { href: string; label: string };
  /** What identifies the record at a glance: a plate, a code. */
  mark?: ReactNode;
  title: ReactNode;
  /** Tooltip of the title: the name as it is stored. */
  hint?: string;
  /** Under the title. Empty entries are left out. */
  meta?: readonly ReactNode[];
  /** At the end: {@link RecordStatuses}, a button. */
  aside?: ReactNode;
}

export function RecordHeader({
  back,
  mark,
  title,
  hint,
  meta = [],
  aside,
}: Readonly<RecordHeaderProps>) {
  const shown = meta.filter((entry) => !isEmpty(entry));
  return (
    <header className="qb-record-header">
      {back ? (
        <Link href={back.href} className="qb-record-back">
          {back.label}
        </Link>
      ) : null}
      <div className="qb-record-identity">
        {mark}
        <div>
          <h1 title={hint}>{title}</h1>
          {shown.length > 0 ? (
            <ul className="qb-record-meta">
              {shown.map((entry, index) => (
                <li key={index}>{entry}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      {aside}
    </header>
  );
}

/** One entry of {@link RecordStatuses}. */
export interface RecordStatusItem {
  id: string;
  label: string;
  tone?: BadgeTone;
  /** Shown as text without a badge background: something that is not there. */
  absent?: boolean;
  /** Tooltip. */
  hint?: string;
  href?: string;
  onSelect?: () => void;
}

/** The states of the record as badges. Each opens what it speaks of. */
export function RecordStatuses({
  label,
  items,
}: Readonly<{ label: string; items: readonly RecordStatusItem[] }>) {
  const id = useId();
  return (
    <div className="qb-record-statuses">
      <p id={id}>{label}</p>
      <ul aria-labelledby={id}>
        {items.map((item) => {
          const badge = (
            <Badge tone={item.tone ?? "neutral"} data-absent={item.absent}>
              {item.label}
            </Badge>
          );
          let content: ReactNode = <span title={item.hint}>{badge}</span>;
          if (item.href)
            content = (
              <Link href={item.href} title={item.hint}>
                {badge}
              </Link>
            );
          else if (item.onSelect)
            content = (
              <button type="button" title={item.hint} onClick={item.onSelect}>
                {badge}
              </button>
            );
          return <li key={item.id}>{content}</li>;
        })}
      </ul>
    </div>
  );
}

/** Props of {@link RecordBoard}. */
export interface RecordBoardProps {
  title: string;
  description?: ReactNode;
  /** The date that the board shows. Without it, the header has no date. */
  cut?: {
    /** `YYYY-MM-DD`. */
    day: string;
    today: string;
    /** `null` for today. */
    onChange: (day: string | null) => void;
  };
  /** A {@link RecordInspector}: at the side, or under the canvas in a narrow space. */
  inspector?: ReactNode;
  /** A {@link RecordTimeline}, under the rest. */
  timeline?: ReactNode;
  /** A {@link RecordCanvas}. */
  children: ReactNode;
}

/** The relations of the record at a date, with the detail of the selected one at the side. */
export function RecordBoard({
  title,
  description,
  cut,
  inspector,
  timeline,
  children,
}: Readonly<RecordBoardProps>) {
  const i18n = useAdminI18n();
  const id = useId();
  const steady = useSteadyTimeline();
  return (
    <section aria-label={title}>
      <Card className="qb-record-board">
        <CardHeader
          title={title}
          description={description}
          actions={
            cut ? (
              <div className="qb-record-cut">
                <label htmlFor={id}>{i18n.t("record.cut")}</label>
                <Input
                  id={id}
                  type="date"
                  value={cut.day}
                  max={cut.today}
                  onChange={(event) => {
                    const { value } = event.target;
                    if (isDay(value) && value <= cut.today)
                      cut.onChange(value === cut.today ? null : value);
                  }}
                />
                <Button
                  variant="secondary"
                  disabled={cut.day === cut.today}
                  onClick={() => {
                    cut.onChange(null);
                  }}
                >
                  {i18n.t("record.today")}
                </Button>
              </div>
            ) : undefined
          }
        />
        <div
          ref={steady.board}
          className="qb-record-columns"
          data-inspector={Boolean(inspector)}
          onPointerDown={steady.onPointerDown}
        >
          <div ref={steady.canvas} className="qb-record-main">
            {children}
          </div>
          {inspector}
          {timeline}
        </div>
      </Card>
    </section>
  );
}

/** One tab of {@link RecordTabs}. */
export interface RecordTab<Id extends string = string> {
  id: Id;
  label: string;
  /** Shown as a badge. */
  count?: number;
}

/** Props of {@link RecordTabs}. */
export interface RecordTabsProps<Id extends string = string> {
  label: string;
  tabs: readonly RecordTab<Id>[];
  current: Id;
  onChange: (id: Id) => void;
  /** At the end of the row of tabs. */
  actions?: ReactNode;
  /** Opens the page at the tabs: the address names one, or something in it. */
  start?: boolean;
  /** The panel of the current tab. */
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}

/** The rest of the record, one part at a time. Arrow keys move between the tabs. */
export function RecordTabs<Id extends string>({
  label,
  tabs,
  current,
  onChange,
  actions,
  start = false,
  children,
  ref,
}: Readonly<RecordTabsProps<Id>>) {
  const i18n = useAdminI18n();
  const id = useId();
  const section = useRef<HTMLElement>(null);
  useImperativeHandle<HTMLElement | null, HTMLElement | null>(ref, () => section.current);
  useStartAt(section, start);
  const chosen = useRef(false);
  const choose = (tab: Id) => {
    chosen.current = true;
    onChange(tab);
  };
  useEffect(() => {
    if (chosen.current) bringIntoView(section.current, "nearest");
    chosen.current = false;
  }, [current]);
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    const index = tabs.findIndex((tab) => tab.id === current);
    const target = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (target === undefined) return;
    const position = (target + tabs.length) % tabs.length;
    const next = tabs[position];
    if (!next) return;
    event.preventDefault();
    choose(next.id);
    const button = list.current?.children[position];
    if (button instanceof HTMLElement) button.focus();
  };
  return (
    <section ref={section} className="qb-record-tabs" aria-labelledby={id}>
      <h2 id={id} className="qb:sr-only">
        {label}
      </h2>
      <Card>
        <header>
          <div ref={list} role="tablist" aria-labelledby={id} onKeyDown={move}>
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`${id}-${tab.id}`}
                aria-selected={tab.id === current}
                tabIndex={tab.id === current ? 0 : -1}
                onClick={() => {
                  choose(tab.id);
                }}
              >
                {tab.label}
                {tab.count === undefined ? null : <Badge>{i18n.number(tab.count)}</Badge>}
              </button>
            ))}
          </div>
          {actions ? <div className="qb-record-tabs-actions">{actions}</div> : null}
        </header>
        <CardBody role="tabpanel" aria-labelledby={`${id}-${current}`}>
          {children}
        </CardBody>
      </Card>
    </section>
  );
}
