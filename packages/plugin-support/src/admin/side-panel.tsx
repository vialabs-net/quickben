"use client";

import { ArrowUpRight, Check, Pencil, Plus } from "lucide-react";
import { useState } from "react";

import { useOptions, useText } from "./context";
import { DatumDialog } from "./dialogs";
import { distance, factValues, moment } from "./format";
import { line, PlaceIcon, StatusIcon } from "./icons";
import { IconButton } from "./parts";

import type { IncidentDetail, RelatedIncident } from "../schemas";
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

export interface SidePanelProps {
  readonly incident: IncidentDetail;
  readonly now: Date;
  /** Add a request for a datum to the message. */
  readonly onAsk: ((key: string, label: string) => void) | null;
  /** Put a variable in the message. */
  readonly onInsert: ((name: string) => void) | null;
  readonly onContact: () => void;
  readonly onOpen: (incident: RelatedIncident) => void;
  /** Shown first on a phone: the state and who has the case. */
  readonly children: ReactNode;
}

/** What support has to know about the case and the person. */
export function SidePanel({
  incident,
  now,
  onAsk,
  onInsert,
  onContact,
  onOpen,
  children,
}: SidePanelProps) {
  const { i18n, t } = useText();
  const options = useOptions();
  const [datum, setDatum] = useState<IncidentDetail["data"][number] | null>(null);
  const isOpen = incident.status !== "resolved";
  const labelOf = (key: string) =>
    i18n.text(options.data.find((entry) => entry.key === key)?.label) || key;
  const missing = incident.data.filter(({ value, required }) => required && value === null);
  const known = incident.data.filter(({ value }) => value !== null);
  const facts = factValues(i18n, options, incident.facts);
  const before = factValues(i18n, options, incident.openedFacts);
  const origin = incident.origin === null ? undefined : options.origins[incident.origin];
  const variables = options.variables.filter(({ key }) => incident.variables[key]);
  const { person, related } = incident;

  return (
    <div className="qbs-facts">
      <section className="qbs-phone-only">{children}</section>
      {isOpen && incident.deadlines.length > 0 && (
        <Section title={t("panel.deadlines")}>
          <dl>
            {incident.deadlines.map(({ kind, dueAt, metAt }) => {
              const left = distance(i18n, dueAt, now);
              return (
                <div key={kind}>
                  <dt>{t(`deadline.${kind}`)}</dt>
                  {metAt ? (
                    <dd>
                      {t("panel.met")}
                      <i>{moment(i18n, metAt, now)}</i>
                    </dd>
                  ) : (
                    <dd data-tone={left.late ? "bad" : undefined}>
                      {left.text}
                      <i>{moment(i18n, dueAt, now)}</i>
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
        </Section>
      )}
      {missing.length > 0 && (
        <Section title={t("panel.missing")}>
          <dl>
            {missing.map((entry) => (
              <div key={entry.key}>
                <dt>{labelOf(entry.key)}</dt>
                <dd className="qbs-choice-pair">
                  {onAsk && !entry.requestedAt && (
                    <button
                      type="button"
                      className="qbs-link"
                      onClick={() => {
                        onAsk(entry.key, labelOf(entry.key));
                      }}
                    >
                      {t("panel.ask")}
                    </button>
                  )}
                  {entry.requestedAt && (
                    <span>{t("panel.asked", { when: moment(i18n, entry.requestedAt, now) })}</span>
                  )}
                  <button
                    type="button"
                    className="qbs-link"
                    onClick={() => {
                      setDatum(entry);
                    }}
                  >
                    {t("panel.write")}
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {incident.steps.length > 0 && (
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
      <Section title={t("panel.person")}>
        <dl>
          <div>
            <dt>{t("panel.name")}</dt>
            <dd>
              {person.href && incident.name ? (
                <AppLink href={person.href}>{incident.name}</AppLink>
              ) : (
                (incident.name ?? <span className="qbs-soft">{t("fact.unknown")}</span>)
              )}
            </dd>
          </div>
          <div>
            <dt>{t("contact.email")}</dt>
            <dd>
              {incident.email ?? <span className="qbs-soft">{t("fact.unknown")}</span>}
              <IconButton
                icon={incident.email ? Pencil : Plus}
                size={13}
                label={t(incident.email ? "contact.correct" : "contact.add")}
                onClick={onContact}
              />
            </dd>
          </div>
          {incident.phone && (
            <div>
              <dt>{t("panel.phone")}</dt>
              <dd className="qbs-num">{incident.phone}</dd>
            </div>
          )}
          {person.lines.map(({ label, value, note }) => (
            <div key={i18n.text(label)}>
              <dt>{i18n.text(label)}</dt>
              <dd>
                {value}
                {note && <i>{i18n.text(note)}</i>}
              </dd>
            </div>
          ))}
          {related && (
            <div>
              <dt>{t("panel.related")}</dt>
              <dd>
                {related.href ? (
                  <AppLink href={related.href}>{i18n.text(related.label) || related.id}</AppLink>
                ) : (
                  i18n.text(related.label) || related.id
                )}
              </dd>
            </div>
          )}
        </dl>
      </Section>
      <Section title={t("panel.context")}>
        <dl>
          {(origin ?? incident.origin) && (
            <div>
              <dt>{t("filter.origin")}</dt>
              <dd className="qbs-with-icon">
                {origin?.icon && <PlaceIcon name={origin.icon} />}
                {i18n.text(origin?.label) || incident.origin}
              </dd>
            </div>
          )}
          {facts.map(({ key, label, value, icon }) => {
            const opened = before.find((fact) => fact.key === key)?.value;
            return (
              <div key={key}>
                <dt>{label}</dt>
                <dd data-tone={incident.warnings.includes(key) ? "now" : undefined}>
                  <span className="qbs-with-icon">
                    {icon && <PlaceIcon name={icon} />}
                    {value}
                  </span>
                  {opened !== undefined && opened !== value && (
                    <i>{t("panel.openedWith", { value: opened })}</i>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </Section>
      {known.length > 0 && (
        <Section title={t("panel.data")}>
          <dl>
            {known.map((entry) => (
              <div key={entry.key}>
                <dt>{labelOf(entry.key)}</dt>
                <dd>
                  {entry.value}
                  {entry.note && <i>{entry.note}</i>}
                  <IconButton
                    icon={Pencil}
                    size={13}
                    label={t("panel.edit", { name: labelOf(entry.key) })}
                    onClick={() => {
                      setDatum(entry);
                    }}
                  />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {onInsert && variables.length > 0 && (
        <Section title={t("panel.variables")}>
          <dl>
            {variables.map(({ key, label }) => (
              <div key={key}>
                <dt>{i18n.text(label)}</dt>
                <dd>
                  {incident.variables[key]}
                  <IconButton
                    icon={Plus}
                    size={13}
                    label={t("panel.insert", { name: i18n.text(label) })}
                    onClick={() => {
                      onInsert(key);
                    }}
                  />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {incident.otherIncidents.length > 0 && (
        <Section title={t("panel.others")}>
          <ul className="qbs-people">
            {incident.otherIncidents.map((other) => (
              <li key={other.id}>
                <button
                  type="button"
                  onClick={() => {
                    onOpen(other);
                  }}
                >
                  <StatusIcon status={other.status} size={14} />
                  <span className="qbs-cut">{other.cause}</span>
                  <span className="qbs-end qbs-soft">{moment(i18n, other.openedAt, now)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {datum && (
        <DatumDialog
          incident={incident}
          datum={datum}
          onClose={() => {
            setDatum(null);
          }}
        />
      )}
    </div>
  );
}
