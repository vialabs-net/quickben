import "@quickben/admin/styles.css";
import "./record.css";

import { FleetRecord, VehicleRecord } from "./demo";

export const metadata = { title: "Record · Quickben Playground" };

/** `@quickben/admin/record`: the page of one record, with its relations at a date. */
export default function RecordPage() {
  return (
    <main className="record-page">
      <VehicleRecord />
      <FleetRecord />
    </main>
  );
}
