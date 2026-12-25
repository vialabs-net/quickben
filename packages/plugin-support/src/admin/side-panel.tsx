"use client";

import { ArrowUpRight, Check, Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { ReviewMenu } from "./case-menus";
import { Go, useOptions, useText } from "./context";
import { DatumDialog } from "./dialogs";
import { capital, distance, factValues, moment } from "./format";
import { line, PlaceIcon, StatusIcon } from "./icons";
import { IconButton } from "./parts";

import type { IncidentDetail } from "../schemas";
import type { LocalizedText } from "@quickben/core";
import type { ReactNode } from "react";

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const isWeb = (href: string) => /^https?:/i.test(href);

/** A link to the record in the app that has it. */
function AppLink({ href, children }: Readonly<{ href: string; children: ReactNode }>) {
  return (
    <a
      className="qbs-link"
      href={href}
      {...(isWeb(href) ? { target: "_blank", rel: "noreferrer" } : {})}
    >
      {children}
      <ArrowUpRight {...line(13)} />
    </a>
  );
}

const Unknown = () => <span className="qbs-soft">{useText().t("fact.unknown")}</span>;

type Row = Readonly<{
  label: string;
  value: ReactNode;
  note?: string | null;
  tone?: "bad" | "now" | null;
}>;

function Rows({ rows }: Readonly<{ rows: readonly Row[] }>) {
  return (
    <dl>
      {rows.map(({ label, value, note, tone }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd data-tone={tone ?? undefined}>
            {value}
            {note && <i>{note}</i>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface SidePanelProps {
  readonly incident: IncidentDetail;
  readonly now: Date;
  /** What the message already asks for. */
  readonly asked: readonly string[];
  /** Add a question to the message. */
  readonly onAsk: ((key: string, question: string) => void) | null;
  readonly onContact: () => void;
  /** Shown first on a phone: the state and who has the case. */
  readonly children: ReactNode;
}

/** What support has to know about the case and the person. */
export function SidePanel({ incident, now, asked, onAsk, onContact, children }: SidePanelProps) {
  const { i18n, t } = useText();
  const options = useOptions();
  const [datum, setDatum] = useState<{ key: string; value: string | null } | null>(null);
  const { person, related, origin, deadlines } = incident;
  const isSystem = options.processes.some(({ id, system }) => id === incident.process && system);
  const labelOf = (key: string) =>
    i18n.text([...options.data, ...options.variables].find((entry) => entry.key === key)?.label) ||
    key;
  const missing = incident.data.filter(({ value, required }) => required && value === null);
  const known = incident.data.filter(({ value }) => value !== null);
  const before = factValues(i18n, options, incident.openedFacts);

  const deadlineRow = ({ kind, dueAt, metAt }: IncidentDetail["deadlines"][number]): Row => {
    const isTaken = kind === "firstResponse" && isSystem;
    const label = t(isTaken ? "deadline.take" : `deadline.${kind}`);
    if (metAt) return { label, value: t("panel.met"), note: capital(moment(i18n, metAt, now)) };
    const { text, late } = distance(i18n, dueAt, now);
    return {
      label,
      value: (
        <>
          {capital(moment(i18n, dueAt, now))}
          {kind === "review" && <ReviewMenu incident={incident} />}
        </>
      ),
      note: text,
      tone: late ? "bad" : null,
    };
  };
  const missingRow = ({ key, requestedAt }: IncidentDetail["data"][number]): Row => {
    const label = labelOf(key);
    const question = i18n.text(options.data.find((entry) => entry.key === key)?.ask);
    const ask = onAsk && (
      <button
        type="button"
        className="qbs-link"
        onClick={() => {
          onAsk(key, question || t("composer.askFor", { name: label }));
        }}
      >
        {t("panel.ask")}
      </button>
    );
    const state = requestedAt && t("panel.asked", { when: moment(i18n, requestedAt, now) });
    return {
      label,
      value: (
        <span className="qbs-choice-pair">
          {asked.includes(key) ? <span>{t("panel.inMessage")}</span> : (state ?? ask)}
          <button
            type="button"
            className="qbs-link"
            onClick={() => {
              setDatum({ key, value: null });
            }}
          >
            {t("panel.write")}
          </button>
        </span>
      ),
    };
  };

  const place = origin === null ? undefined : options.origins[origin];
  const contact: Row[] = [
    {
      label: t("contact.email"),
      value: (
        <>
          {incident.email ?? <Unknown />}
          <IconButton
            icon={incident.email ? Pencil : Plus}
            size={13}
            label={t(incident.email ? "contact.correct" : "contact.add")}
            onClick={onContact}
          />
        </>
      ),
    },
    { label: t("panel.phone"), value: incident.phone ?? <Unknown /> },
    ...(origin === null
      ? []
      : [{ label: t("filter.origin"), value: i18n.text(place?.label) || origin }]),
  ];
  const link = related && (i18n.text(related.label) || related.id);
  const links: Row[] = [
    ...(person.href
      ? [
          {
            label: t("panel.record"),
            value: <AppLink href={person.href}>{t("panel.open")}</AppLink>,
          },
        ]
      : []),
    ...(related
      ? [
          {
            label: t("panel.related"),
            value: related.href ? <AppLink href={related.href}>{link}</AppLink> : link,
          },
        ]
      : []),
  ];
  const facts = factValues(i18n, options, incident.facts).flatMap((fact) => {
    const section = options.facts.find(({ key }) => key === fact.key)?.section;
    if (section === false) return [];
    const warning = incident.warnings.find(({ key }) => key === fact.key);
    const opened = before.find(({ key }) => key === fact.key)?.value;
    const row: Row = {
      label: fact.label,
      value: (
        <span className="qbs-with-icon">
          {fact.icon && <PlaceIcon name={fact.icon} />}
          {fact.value}
        </span>
      ),
      note:
        i18n.text(warning?.hint) ||
        (opened && opened !== fact.value ? t("panel.openedWith", { value: opened }) : null),
      tone: warning ? "now" : null,
    };
    return [{ section, row }];
  });
  // In the order the app gave them: first the ones of the person, then the ones of the case.
  const sections = new Map<string, Row[]>([[t("panel.person"), isSystem ? [] : contact]]);
  const add = (section: LocalizedText | null | undefined, other: string, row: Row) => {
    const title = i18n.text(section) || other;
    sections.set(title, [...(sections.get(title) ?? []), row]);
  };
  for (const { section, label, value, note } of person.lines) {
    add(section, t("panel.person"), { label: i18n.text(label), value, note: i18n.text(note) });
  }
  for (const row of links) add(null, t("panel.person"), row);
  for (const { section, row } of facts) add(section, t("panel.context"), row);

  return (
    <div className="qbs-facts">
      <section className="qbs-phone-only">{children}</section>
      {incident.status !== "resolved" && deadlines.length > 0 && (
        <Section title={t("panel.deadlines")}>
          <Rows
            rows={[
              ...(incident.severity === "high"
                ? [{ label: t("cause.severity"), value: t("severity.high") }]
                : []),
              ...deadlines.map(deadlineRow),
            ]}
          />
        </Section>
      )}
      {missing.length > 0 && (
        <Section title={t("panel.missing")}>
          <Rows rows={missing.map(missingRow)} />
        </Section>
      )}
      {[...sections].map(
        ([title, rows]) =>
          rows.length > 0 && (
            <Section key={title} title={title}>
              <Rows rows={rows} />
            </Section>
          ),
      )}
      {known.length > 0 && (
        <Section title={t("panel.data")}>
          <Rows
            rows={known.map((entry) => ({
              label: labelOf(entry.key),
              value: (
                <>
                  {entry.value}
                  <IconButton
                    icon={Pencil}
                    size={13}
                    label={t("panel.edit", { name: labelOf(entry.key) })}
                    onClick={() => {
                      setDatum(entry);
                    }}
                  />
                </>
              ),
              note: entry.note,
            }))}
          />
        </Section>
      )}
      {!isSystem && incident.steps.length > 1 && (
        <Section title={t("panel.progress")}>
          <ol className="qbs-steps">
            {incident.steps.map(({ id, label, state, at }) => (
              <li
                key={id}
                data-state={state}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span className="qbs-step-mark">{state === "done" && <Check {...line(11)} />}</span>
                <span>{i18n.text(label)}</span>
                <span className="qbs-end qbs-num">{at && moment(i18n, at, now)}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}
      {incident.otherIncidents.length > 0 && (
        <Section title={t("panel.others")}>
          <ul className="qbs-people">
            {incident.otherIncidents.map((other) => (
              <li key={other.id}>
                <Go to={`/incidents/${other.id}`}>
                  <StatusIcon status={other.status} size={14} />
                  <span className="qbs-cut">{other.cause}</span>
                  <span className="qbs-end qbs-soft">{moment(i18n, other.openedAt, now)}</span>
                </Go>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {datum && (
        <DatumDialog
          incident={incident}
          title={labelOf(datum.key)}
          fields={[{ key: datum.key, label: t("datum.value"), value: datum.value }]}
          onClose={() => {
            setDatum(null);
          }}
        />
      )}
    </div>
  );
}
