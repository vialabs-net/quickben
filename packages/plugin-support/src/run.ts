import { ensureCatalog } from "./catalog";
import { followMerges } from "./causes";
import { INCIDENTS } from "./collections";
import { missDeadlines } from "./deadlines";
import { detectAll } from "./detection";
import { stateOf } from "./options";
import { listenersOf, tellTeam } from "./overdue";
import { settleActions } from "./replies";
import { all, changeIncident, SYSTEM } from "./store";
import { iso } from "./time";

import type { DetectionResult } from "./detection";
import type { IncidentRecord } from "./records";
import type { Quickben } from "@quickben/core";

/** Record each deadline that passed, once. */
export async function markMissedDeadlines(qb: Quickben, now = new Date()): Promise<number> {
  const due = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { status: { ne: "resolved" }, dueAt: { lte: iso(now) } },
    select: ["id"],
  });
  const listeners = await listenersOf(qb);
  let count = 0;
  for (const { id } of due) {
    count += await changeIncident(qb, id, (change) => {
      if (change.incident.status === "resolved") return 0;
      const { incident } = change;
      const { deadlines, missed } = missDeadlines(incident.deadlines, now, listeners(incident));
      change.set({ deadlines });
      for (const { kind, dueAt } of missed) {
        change.log(SYSTEM, "deadline_missed", { data: { kind }, at: dueAt });
      }
      return missed.length;
    });
  }
  return count;
}

/** What {@link runSupport} did. */
export interface SupportRun {
  readonly detection: readonly DetectionResult[];
  readonly missedDeadlines: number;
  readonly staleActions: number;
  /** Emails sent to the team, with the option `overdueEmails`. */
  readonly overdueEmails: number;
}

/**
 * One round of support: ask the detectors, open, update, close and reopen incidents, record the
 * deadlines that passed and settle the messages a stopped server left half way. It never writes to
 * the people of the incidents. With `overdueEmails`, it tells the team which deadlines passed, in
 * one email for each person. Call it every few minutes from a scheduled job; two rounds at once do
 * not repeat anything.
 */
export async function runSupport(qb: Quickben, now = new Date()): Promise<SupportRun> {
  const state = stateOf(qb);
  await ensureCatalog(qb, state);
  const detection = await detectAll(qb, state, now);
  await followMerges(qb);
  const missedDeadlines = await markMissedDeadlines(qb, now);
  const staleActions = await settleActions(qb, now);
  const overdueEmails = await tellTeam(qb, now);
  return { detection, missedDeadlines, staleActions, overdueEmails };
}
