import Link from "next/link";

import { cn } from "../ui/cn";
import { isEmpty } from "../ui/empty";

import type { CSSProperties, ReactNode } from "react";

/** A label and its value. Entries without a value are left out. */
export type RecordFact = readonly [label: string, value: ReactNode];

/** Facts of a record: in rows, or in columns with the label over the value. */
export function RecordFacts({
  facts,
  layout = "rows",
  className,
}: Readonly<{
  facts: readonly RecordFact[];
  layout?: "rows" | "columns";
  className?: string;
}>) {
  return (
    <dl className={cn("qb-record-facts", className)} data-layout={layout}>
      {facts.map(([label, value]) =>
        isEmpty(value) ? null : (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

/** Props of {@link RecordInspector}. */
export interface RecordInspectorProps {
  /** Accessible name. */
  label: string;
  /** Over the title: the role. */
  kicker: ReactNode;
  /** Any CSS color, as in the canvas and the timeline. */
  color?: string;
  /** At the end of the kicker: `In force today`. */
  standing?: ReactNode;
  title: ReactNode;
  /** Tooltip of the title: the name as it is stored. */
  hint?: string;
  facts?: readonly RecordFact[];
  /** {@link RecordSection}s. */
  children?: ReactNode;
}

/** The detail of the selected relation, at the side of the board. */
export function RecordInspector({
  label,
  kicker,
  color,
  standing,
  title,
  hint,
  facts,
  children,
}: Readonly<RecordInspectorProps>) {
  return (
    <aside
      className="qb-record-inspector"
      aria-label={label}
      style={{ "--qb-record-color": color } as CSSProperties}
    >
      <p className="qb-record-role">
        <i />
        {kicker}
        {standing ? <span>{standing}</span> : null}
      </p>
      <h2 title={hint}>{title}</h2>
      {facts ? <RecordFacts facts={facts} /> : null}
      {children}
    </aside>
  );
}

/** A titled part of the inspector or of a tab. */
export function RecordSection({
  title,
  children,
  className,
}: Readonly<{ title: string; children: ReactNode; className?: string }>) {
  return (
    <section className={cn("qb-record-section", className)}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** {@link RecordSection}s side by side, as many as fit. */
export function RecordColumns({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="qb-record-sections">{children}</div>;
}

/** A source of a relation. */
export interface RecordEvidenceItem {
  id: string;
  title: ReactNode;
  detail?: ReactNode;
  /** It contradicts the relation. */
  disputes?: boolean;
  /** Opens the source: a link with `href`, else a button. */
  action?: { label: string; href?: string; onSelect?: () => void };
}

function EvidenceAction({
  label,
  href,
  onSelect,
}: Readonly<NonNullable<RecordEvidenceItem["action"]>>) {
  if (href) return <Link href={href}>{label}</Link>;
  return (
    <button type="button" onClick={onSelect}>
      {label}
    </button>
  );
}

/** Why a relation is held to be true, or who disputes it. */
export function RecordEvidence({ items }: Readonly<{ items: readonly RecordEvidenceItem[] }>) {
  return (
    <ul className="qb-record-evidence">
      {items.map((item) => (
        <li key={item.id} data-disputes={item.disputes}>
          <strong>{item.title}</strong>
          {item.detail ? <span>{item.detail}</span> : null}
          {item.action ? <EvidenceAction {...item.action} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** One row of {@link RecordList}. */
export interface RecordListItem {
  id: string;
  /** A picture or a code, before the text. */
  mark?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** At the end of the row: a date, an amount, a badge. */
  end?: ReactNode;
  href?: string;
}

/** Rows with a title, a detail and a value at the end. Those with `href` are links. */
export function RecordList({ items }: Readonly<{ items: readonly RecordListItem[] }>) {
  return (
    <ul className="qb-record-list">
      {items.map((item) => {
        const content = (
          <>
            {item.mark}
            <strong>{item.title}</strong>
            {isEmpty(item.detail) ? null : <small>{item.detail}</small>}
            {isEmpty(item.end) ? null : <span>{item.end}</span>}
          </>
        );
        const props = { "data-mark": Boolean(item.mark) };
        return (
          <li key={item.id}>
            {item.href ? (
              <Link href={item.href} {...props}>
                {content}
              </Link>
            ) : (
              <div {...props}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** One entry of {@link RecordMenu}. */
export interface RecordMenuItem {
  id: string;
  title: ReactNode;
  detail?: ReactNode;
  /** At the end of the entry. */
  badge?: ReactNode;
}

/** Entries of one kind. */
export interface RecordMenuGroup {
  title: string;
  items: readonly RecordMenuItem[];
  /** Under the entries. */
  note?: ReactNode;
  /** Starts closed, unless the current entry is in it. */
  folded?: boolean;
}

/** Props of {@link RecordMenu}. */
export interface RecordMenuProps {
  /** Accessible name. */
  label: string;
  /** Over the groups. Default: `label`. */
  heading?: ReactNode;
  groups: readonly RecordMenuGroup[];
  current: string | null;
  onSelect: (id: string) => void;
  /** Under the groups. */
  children?: ReactNode;
}

/** What can be opened next to it, by kind. It fits the side panel of the file viewer. */
export function RecordMenu({
  label,
  heading,
  groups,
  current,
  onSelect,
  children,
}: Readonly<RecordMenuProps>) {
  const list = (items: readonly RecordMenuItem[]) =>
    items.length === 0 ? null : (
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === current}
              onClick={() => {
                onSelect(item.id);
              }}
            >
              <strong>{item.title}</strong>
              {isEmpty(item.detail) ? null : <small>{item.detail}</small>}
              {item.badge}
            </button>
          </li>
        ))}
      </ul>
    );
  return (
    <nav className="qb-record-menu" aria-label={label}>
      {heading ?? <h3 className="qb-heading">{label}</h3>}
      {groups.map(({ title, items, note, folded }) =>
        folded ? (
          <details key={title} open={items.some((item) => item.id === current)}>
            <summary>{title}</summary>
            {list(items)}
            {note ? <RecordNote>{note}</RecordNote> : null}
          </details>
        ) : (
          <section key={title}>
            <h4>{title}</h4>
            {list(items)}
            {note ? <RecordNote>{note}</RecordNote> : null}
          </section>
        ),
      )}
      {children}
    </nav>
  );
}

/** Text in place of content: loading, nothing to show, no access. */
export function RecordNote({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="qb-record-note">{children}</p>;
}
