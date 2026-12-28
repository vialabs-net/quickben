"use client";

import { useAdminI18n } from "@quickben/admin/i18n";
import {
  dayLabel,
  isDay,
  phaseAt,
  RecordBoard,
  RecordCanvas,
  RecordCard,
  RecordColumns,
  RecordEvidence,
  RecordFacts,
  RecordGroup,
  RecordHeader,
  RecordInspector,
  RecordList,
  RecordMenu,
  RecordPage,
  RecordSection,
  RecordStatuses,
  RecordSubject,
  RecordTabs,
  RecordTiles,
  RecordTimeline,
  useAddress,
} from "@quickben/admin/record";
import { MediaViewer } from "@quickben/admin/viewer";
import { useState } from "react";

import { events, fleet, kinds, markerKinds, models, roles, timeZone, today } from "./data";

const standing = { current: "In force", ended: "Ended", later: "Not yet" };
const files = [
  { id: "certificate", title: "Registration certificate", src: "/viewer/certificate.pdf" },
  { id: "odometer", title: "Odometer photo", src: "/viewer/odometer.svg" },
];

const Picture = () => (
  <span className="record-picture" aria-hidden>
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path d="M3 16V9l3-4h9l3 4h3v7M3 16h18" />
      <circle cx="7.5" cy="16.5" r="2" />
      <circle cx="16.5" cy="16.5" r="2" />
    </svg>
  </span>
);

function Files() {
  const [file, setFile] = useState("certificate");
  return (
    <MediaViewer
      current={file}
      onCurrentChange={setFile}
      items={files.map(({ id, title, src }) => ({
        id,
        title,
        file: { src, name: src.slice(src.lastIndexOf("/") + 1) },
        panel: (
          <RecordMenu
            label="Files of the vehicle"
            current={file}
            onSelect={setFile}
            groups={[{ title: "Papers", items: files, note: "Missing: insurance policy." }]}
          />
        ),
      }))}
    />
  );
}

const tabs = [
  { id: "files", label: "Files", count: files.length },
  { id: "activity", label: "Activity" },
] as const;

/** Who has had a role on a vehicle, at any date. The address opens it as it was left. */
export function VehicleRecord({
  initial,
}: Readonly<{ initial: { at?: string; role?: string; tab?: string } }>) {
  const i18n = useAdminI18n();
  const [day, setDay] = useState(isDay(initial.at) && initial.at < today ? initial.at : null);
  const [chosen, setChosen] = useState(initial.role ?? null);
  const [tab, setTab] = useState(tabs.find(({ id }) => id === initial.tab)?.id ?? "files");
  useAddress({ at: day, role: chosen, tab: tab === "files" ? null : tab });

  const cut = day ?? today;
  const current = roles.filter((role) => phaseAt(role, cut, timeZone) === "current");
  const selected = roles.find(({ id }) => id === chosen) ?? current[0];
  const kind = kinds.find(({ id }) => id === selected?.kind);
  const choose = (id: string) => {
    setChosen(id);
  };
  const cutLabel = day ? `on ${dayLabel(day, i18n)}` : "today";
  return (
    <RecordPage>
      <RecordHeader
        back={{ href: "/ui/directory", label: "Customers" }}
        mark={<span className="record-plate">QB-2048</span>}
        title="Northwind Courier 2.0"
        meta={["2026", "Blue", "48,215 km"]}
        aside={
          <RecordStatuses
            label="Papers"
            items={[
              { id: "registration", label: "Registration", tone: "green", hint: "Valid" },
              { id: "insurance", label: "Insurance", absent: true, hint: "Missing" },
            ]}
          />
        }
      />
      <RecordBoard
        title="Roles"
        description={`Who has a role on the vehicle ${cutLabel}.`}
        cut={{ day: cut, today, onChange: setDay }}
        inspector={
          selected && kind ? (
            <RecordInspector
              label="Selected role"
              kicker={kind.label}
              color={kind.color}
              standing={standing[phaseAt(selected, cut, timeZone)]}
              title={selected.who}
              facts={[
                ["Since", selected.from && dayLabel(selected.from, i18n)],
                ["Until", selected.to && dayLabel(selected.to, i18n)],
              ]}
            >
              <RecordSection title="Evidence">
                <RecordEvidence
                  items={[
                    {
                      id: selected.id,
                      title: selected.source,
                      disputes: selected.status === "disputed",
                    },
                  ]}
                />
              </RecordSection>
            </RecordInspector>
          ) : null
        }
        timeline={
          <RecordTimeline
            title="History"
            lanes={kinds.map(({ id, label, color }) => ({
              id,
              label,
              color,
              rows: roles
                .filter((role) => role.kind === id)
                .map((role) => ({ ...role, label: role.who })),
            }))}
            markers={events}
            markerKinds={markerKinds}
            markersLabel="Events"
            cut={cut}
            today={today}
            onCut={(next) => {
              setDay(next === today ? null : next);
            }}
            selectedId={selected?.id ?? null}
            onSelect={choose}
          />
        }
      >
        <RecordCanvas
          stage={
            <RecordSubject mark={<Picture />} title="Northwind Courier 2.0">
              <span>{`${String(current.length)} roles ${cutLabel}`}</span>
            </RecordSubject>
          }
          wires={current.map(({ id, status }) => ({
            id,
            status,
            selected: id === selected?.id,
          }))}
          emphasis="relations"
          message={current.length === 0 ? `Nobody has a role ${cutLabel}.` : undefined}
        >
          {current.map((role) => (
            <RecordCard
              key={role.id}
              wire={role.id}
              kicker={kinds.find(({ id }) => id === role.kind)?.label}
              color={kinds.find(({ id }) => id === role.kind)?.color}
              note={role.from && dayLabel(role.from, i18n)}
              title={role.who}
              status={role.status}
              selected={role.id === selected?.id}
              onSelect={() => {
                choose(role.id);
              }}
            />
          ))}
        </RecordCanvas>
      </RecordBoard>
      <RecordTabs
        label="The rest of the record"
        tabs={tabs}
        current={tab}
        onChange={setTab}
        start={Boolean(initial.tab)}
      >
        {tab === "files" ? (
          <Files />
        ) : (
          <RecordColumns>
            <RecordSection title="Events">
              <RecordList
                items={events.map(({ id, label, at }) => ({
                  id,
                  title: label,
                  end: dayLabel(at, i18n),
                }))}
              />
            </RecordSection>
            <RecordSection title="Data sheet">
              <RecordFacts
                layout="columns"
                facts={[
                  ["Fuel", "Electric"],
                  ["Doors", "5"],
                  ["Weight", "1,480 kg"],
                ]}
              />
            </RecordSection>
          </RecordColumns>
        )}
      </RecordTabs>
    </RecordPage>
  );
}

/** A company with many vehicles: figures and models in place of each one. */
export function FleetRecord() {
  const i18n = useAdminI18n();
  const [day, setDay] = useState<string | null>(null);
  const cut = day ?? today;
  const step = fleet.totals?.findLastIndex((entry) => entry.day <= cut) ?? -1;
  const total = fleet.totals?.[step]?.total ?? 0;
  const held = models
    .map(({ id, name, counts }) => ({ id, name, count: counts[step] ?? 0 }))
    .filter(({ count }) => count > 0);
  return (
    <RecordPage>
      <RecordBoard
        title="A fleet"
        description="With too many relations to draw each one, the board counts them."
        cut={{ day: cut, today, onChange: setDay }}
        timeline={
          <RecordTimeline
            title="History"
            lanes={[fleet]}
            cut={cut}
            today={today}
            onCut={(next) => {
              setDay(next === today ? null : next);
            }}
          />
        }
      >
        <RecordCanvas
          stage={
            <RecordSubject title="Cedar Logistics">
              <span>{`${i18n.number(total)} vehicles`}</span>
            </RecordSubject>
          }
          wires={[{ id: "models", status: "confirmed" }]}
          emphasis="relations"
          message={held.length === 0 && "No vehicles on this date."}
        >
          <RecordGroup
            label="Owner"
            detail={held.length === 1 ? "1 model" : `${String(held.length)} models`}
            color={fleet.color ?? ""}
            wire="models"
          >
            <RecordTiles size="md">
              {held.map(({ id, name, count }) => (
                <RecordCard
                  key={id}
                  title={name}
                  footer={`${String(count)} vehicles`}
                  onSelect={() => {
                    globalThis.location.assign("/ui/directory");
                  }}
                />
              ))}
            </RecordTiles>
          </RecordGroup>
        </RecordCanvas>
      </RecordBoard>
    </RecordPage>
  );
}
