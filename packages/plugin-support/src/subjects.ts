import { ACTIONS, EVENTS, INCIDENTS } from "./collections";
import { eraseImages } from "./images";
import { deleteFiles, filesOf } from "./inbox";
import { stateOf } from "./options";
import {
  all,
  atomic,
  changeIncident,
  erasedSubject,
  first,
  joinIncident,
  loadChange,
  resolveIncident,
  system,
  SYSTEM,
} from "./store";

import type { ActionRecord, EventRecord, IncidentRecord, Resolution } from "./records";
import type { Change } from "./store";
import type { Quickben } from "@quickben/core";

/** Replace an id where it is a whole part of a key: `orders|user:1` has the parts of `user:1`. */
const replaceId = (key: string, from: string, to: string): string =>
  key
    .split(/([|:])/)
    .map((part) => (part === from ? to : part))
    .join("");

async function holderOf(
  { qb, incident }: Change,
  field: "openKey" | "detectionKey",
  key: string | null,
): Promise<IncidentRecord | null> {
  const holder = key && (await first<IncidentRecord>(qb, INCIDENTS, { [field]: { eq: key } }));
  return holder && holder.id !== incident.id ? holder : null;
}

/**
 * Give the incidents of one person to another, when the app joins two records of the same
 * person. `from` and `to` are ids as in `subject.person`. An incident that `to` already has
 * open closes as a duplicate. Call it after your own transaction commits; repeating it is safe.
 */
export async function moveSubject(qb: Quickben, from: string, to: string): Promise<number> {
  const incidents = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { person: { eq: from } },
    sort: "number",
  });
  for (const { id } of incidents) {
    await changeIncident(qb, id, async (change) => {
      const { incident } = change;
      const move = (key: string | null) => (key === null ? null : replaceId(key, from, to));
      const keys = { openKey: move(incident.openKey), detectionKey: move(incident.detectionKey) };
      change.set({ subject: replaceId(incident.subject, from, to), person: to });
      const follower = await holderOf(change, "detectionKey", keys.detectionKey);
      if (incident.status === "resolved") {
        change.set(follower ? { detectionKey: null } : keys);
        return;
      }
      const rival = await holderOf(change, "openKey", keys.openKey);
      const open = rival ?? (follower?.status === "resolved" ? null : follower);
      if (open) {
        change.set({ detectionKey: null });
        await joinIncident(change, open, new Date());
        return;
      }
      if (follower) {
        await change.qb.update(INCIDENTS, follower.id, { detectionKey: null }, system);
      }
      change.set(keys);
    });
  }
  return incidents.length;
}

/** How it closed. The text stays only when others closed the same way: then it names nobody. */
async function anonymousResolution(
  { qb, incident }: Change,
  resolution: Resolution | null,
): Promise<Resolution> {
  if (!resolution) return { type: "erased" };
  const { type, text } = resolution;
  if (!text) return { type };
  const closed = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { cause: { eq: incident.cause }, id: { ne: incident.id }, status: { eq: "resolved" } },
    select: ["resolution", "person"],
  });
  const isShared = closed.some(
    (other) =>
      other.resolution?.text === text &&
      (other.person === null || other.person !== incident.person),
  );
  return isShared ? { type, text } : { type };
}

/**
 * Erase what support knows about a person: their name and contact, the context, the data, the
 * notes, the messages with the images that nothing else has, the emails they sent with their
 * files, and the history. The incidents stay with their cause, their dates and the facts marked
 * `anonymous`, so the figures of each cause do not change.
 *
 * `id` is the one of `subject.person` or `subject.key`. Erase the person in the app first: a
 * detector that still sees them opens new incidents. Returns how many incidents it erased.
 */
export async function eraseSubject(qb: Quickben, id: string): Promise<number> {
  const { facts: definitions } = stateOf(qb);
  const incidents = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { or: [{ person: { eq: id } }, { subject: { eq: id } }] },
    sort: "number",
  });
  for (const { id: incident } of incidents) {
    const own = { incident: { eq: incident } };
    await eraseImages(qb, incident);
    // Before the case: if this stops, erasing them again still finds the files.
    await deleteFiles(qb, filesOf(await all<EventRecord>(qb, EVENTS, { where: own })));
    const files = await atomic(qb, async (tx) => {
      const change = await loadChange(tx, incident);
      const { status, facts, openedFacts, resolution } = change.incident;
      const wasClosed = status === "resolved" && resolution !== null;
      const keep = (all: IncidentRecord["facts"]) =>
        Object.fromEntries(Object.entries(all).filter(([key]) => definitions[key]?.anonymous));
      if (!wasClosed) resolveIncident(change, SYSTEM, { type: "erased" }, new Date());
      change.set({
        subject: erasedSubject(),
        person: null,
        name: null,
        email: null,
        phone: null,
        contact: null,
        summary: null,
        facts: keep(facts),
        openedFacts: keep(openedFacts),
        related: null,
        data: {},
        openKey: null,
        detectionKey: null,
        signalKey: null,
        replyCode: null,
        resolution: await anonymousResolution(change, wasClosed ? resolution : null),
      });
      change.log(SYSTEM, "erased");
      await change.save();
      for (const action of await all<ActionRecord>(tx, ACTIONS, { where: own })) {
        await tx.delete(ACTIONS, action.id, system);
      }
      const past = await all<EventRecord>(tx, EVENTS, {
        where: { ...own, type: { ne: "erased" } },
      });
      for (const event of past) await tx.delete(EVENTS, event.id, system);
      return filesOf(past);
    });
    // The ones that arrived meanwhile.
    await deleteFiles(qb, files);
  }
  return incidents.length;
}
