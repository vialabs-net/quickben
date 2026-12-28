import type { RecordStatus, TimelineLane, TimelineMarkerKind } from "@quickben/admin/record";

/** The day the data ends, so that the page is always the same. */
export const today = "2026-12-01";
export const timeZone = "UTC";

interface Role {
  id: string;
  kind: string;
  who: string;
  from: string | null;
  to: string | null;
  status: RecordStatus;
  source: string;
}

export const kinds = [
  { id: "owner", label: "Owner", color: "#2563eb" },
  { id: "operator", label: "Operator", color: "#0d9488" },
  { id: "insurer", label: "Insurer", color: "#b45309" },
] as const;

export const roles: Role[] = [
  {
    id: "o1",
    kind: "owner",
    who: "Harbor Motors",
    from: "2023-11-02",
    to: "2024-03-15",
    status: "confirmed",
    source: "Invoice 1042",
  },
  {
    id: "o2",
    kind: "owner",
    who: "Ada Lovelace",
    from: "2024-03-15",
    to: null,
    status: "confirmed",
    source: "Registration certificate",
  },
  {
    id: "p1",
    kind: "operator",
    who: "Grace Hopper",
    from: "2025-02-01",
    to: null,
    status: "proposed",
    source: "Delivery form",
  },
  {
    id: "i1",
    kind: "insurer",
    who: "Granite Insurance",
    from: "2024-03-20",
    to: "2026-03-20",
    status: "confirmed",
    source: "Policy 88-201",
  },
  {
    id: "i2",
    kind: "insurer",
    who: "Fjord Insurance",
    from: "2026-03-20",
    to: null,
    status: "disputed",
    source: "Policy 90-114",
  },
];

export const markerKinds: Record<string, TimelineMarkerKind> = {
  service: { label: "Service", shape: "diamond" },
  file: { label: "File", shape: "square", color: "#52525b" },
};

export const events = [
  { id: "e1", kind: "file", at: "2024-03-15", label: "Registration certificate" },
  { id: "e2", kind: "service", at: "2025-04-08", label: "Service at 15,000 km" },
  { id: "e3", kind: "service", at: "2026-05-19", label: "Service at 40,000 km" },
];

/** The same board for who has too many relations to draw one by one. */
export const fleet: TimelineLane = {
  id: "fleet",
  label: "Owner",
  color: "#2563eb",
  totals: [
    { day: "2023-02-01", total: 8 },
    { day: "2024-06-15", total: 31 },
    { day: "2025-09-01", total: 58 },
    { day: "2026-04-10", total: 46 },
  ],
  totalLabel: (total) => `${String(total)} vehicles`,
};

/** One count for each entry of the totals of the fleet. */
export const models = [
  { id: "courier", name: "Northwind Courier", counts: [8, 18, 30, 24] },
  { id: "atlas", name: "Northwind Atlas", counts: [0, 8, 17, 13] },
  { id: "pico", name: "Harbor Pico", counts: [0, 5, 11, 9] },
];
