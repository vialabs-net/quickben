/** What the collections hold, for the assertions. */
import { ACTIONS, CAUSES, EVENTS, INCIDENTS } from "../src/collections";
import { all } from "../src/store";

import type { ActionRecord, CauseRecord, EventRecord, IncidentRecord } from "../src";
import type { Quickben } from "@quickben/core";

export const incidentsIn = (qb: Quickben) => all<IncidentRecord>(qb, INCIDENTS, { sort: "number" });
export const actionsIn = (qb: Quickben) => all<ActionRecord>(qb, ACTIONS, { sort: "createdAt" });
export const eventsIn = async (qb: Quickben, incident?: string) => {
  const where = incident ? { incident: { eq: incident } } : {};
  return (await all<EventRecord>(qb, EVENTS, { where, sort: "key" })).filter(
    ({ type }) => type !== "sending",
  );
};
export const typesIn = async (qb: Quickben, incident?: string) =>
  (await eventsIn(qb, incident)).map(({ type }) => type);

export async function causeByCode(qb: Quickben, code: string): Promise<CauseRecord> {
  const [cause] = await all<CauseRecord>(qb, CAUSES, { where: { code: { eq: code } } });
  if (!cause) throw new Error(`No cause ${code}`);
  return cause;
}

export async function onlyIncident(qb: Quickben): Promise<IncidentRecord> {
  const rows = await incidentsIn(qb);
  if (rows.length !== 1 || !rows[0]) throw new Error(`Expected 1 incident, got ${rows.length}`);
  return rows[0];
}
