import "@quickben/admin/styles.css";
import "./record.css";

import { Suspense } from "react";

import { FleetRecord, VehicleRecord } from "./demo";

export const metadata = { title: "Record · Quickben Playground" };

type SearchParams = Promise<{ at?: string; role?: string; tab?: string }>;

async function Vehicle({ searchParams }: Readonly<{ searchParams: SearchParams }>) {
  return <VehicleRecord initial={await searchParams} />;
}

/** `@quickben/admin/record`: the page of one record, with its relations at a date. */
export default function RecordPage({ searchParams }: Readonly<{ searchParams: SearchParams }>) {
  return (
    <main className="record-page">
      <Suspense>
        <Vehicle searchParams={searchParams} />
      </Suspense>
      <FleetRecord />
    </main>
  );
}
