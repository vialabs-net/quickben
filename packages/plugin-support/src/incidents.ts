import { NotFoundError, ValidationError } from "@quickben/core";

import { ensureCatalog } from "./catalog";
import { cleanEmail } from "./channel";
import { CAUSES, INCIDENTS } from "./collections";
import { meetDeadlines, startReview } from "./deadlines";
import { SupportError } from "./errors";
import { cleanFacts, stateOf } from "./options";
import { unclassifiedCode } from "./process";
import { isContact } from "./records";
import {
  applyCause,
  atomic,
  causeOf,
  changeIncident,
  first,
  isErased,
  loadChange,
  openIncident,
  openKeyOf,
  reopenIncident,
  resolveIncident,
} from "./store";
import { iso } from "./time";

import type { Resolver, Severity, SubjectWithFacts, SupportProcess } from "./process";
import type { CauseRecord, Datum, IncidentRecord, OpenStatus, StaffActor } from "./records";
import type { Change } from "./store";
import type { Quickben } from "@quickben/core";

export const invalid = (path: string, message: string) => new ValidationError([{ path, message }]);

export function processOf(qb: Quickben, id: string): SupportProcess {
  const process = stateOf(qb).processes.get(id);
  if (!process) throw invalid("process", `No process "${id}"`);
  return process;
}

/** Refuses a closed incident: reopen it first. */
export function assertOpen({ incident }: Change): void {
  if (incident.status === "resolved") {
    throw new SupportError("resolved", "The incident is closed. Reopen it first");
  }
}

/** One open incident for each subject, process and cause. */
async function refuseSecond(
  qb: Quickben,
  incident: Pick<IncidentRecord, "process" | "subject"> & { readonly id?: string },
  cause: string,
) {
  const other = await first<IncidentRecord>(qb, INCIDENTS, {
    openKey: { eq: openKeyOf(incident.process, cause, incident.subject) },
  });
  if (other && other.id !== incident.id) {
    const { id, number } = other;
    throw new SupportError("already_open", `Incident ${String(number)} is open for this cause`, {
      id,
      number,
    });
  }
}

export interface NewIncident {
  readonly process: string;
  /** Default: the unclassified cause of the process. */
  readonly cause?: string;
  /** Id of a person found with `people.search`. */
  readonly person?: string;
  readonly step?: string;
  readonly origin?: string;
  readonly severity?: Severity;
  readonly summary: string;
  readonly note?: string;
}

async function findSubject(qb: Quickben, input: NewIncident): Promise<SubjectWithFacts> {
  if (!input.person) return { subject: { key: `case:${crypto.randomUUID()}` } };
  const found = await stateOf(qb).people?.load(input.person, input.process, qb);
  if (!found) throw invalid("person", "Person not found");
  return found;
}

/** Open an incident by hand. It starts assigned to who opens it. */
export async function createIncident(
  qb: Quickben,
  input: NewIncident,
  actor: StaffActor,
): Promise<IncidentRecord> {
  const state = stateOf(qb);
  const process = processOf(qb, input.process);
  if (input.step !== undefined && !process.steps.some(({ id }) => id === input.step)) {
    throw invalid("step", `No step "${input.step}" in "${process.id}"`);
  }
  await ensureCatalog(qb, state);
  const { subject, facts } = await findSubject(qb, input);
  return atomic(qb, async (tx) => {
    const cause = input.cause
      ? await causeOf(tx, input.cause)
      : await first<CauseRecord>(tx, CAUSES, { code: { eq: unclassifiedCode(process) } });
    if (cause?.process !== process.id) throw invalid("cause", "No such cause in this process");
    await refuseSecond(tx, { process: process.id, subject: subject.key }, cause.id);
    const now = new Date();
    const change = await openIncident(tx, {
      process: process.id,
      cause,
      subject: { ...subject, origin: input.origin ?? subject.origin ?? null },
      now,
      fields: {
        summary: input.summary,
        step: input.step ?? cause.step,
        facts: cleanFacts(state, facts),
        assignee: actor.id,
        assigneeName: actor.name,
        ...(cause.unclassified ? {} : { confirmedCause: cause.id }),
        ...(input.severity ? { severity: input.severity } : {}),
      },
    });
    change.log(actor, "opened", { at: now });
    if (input.note) change.log(actor, "note", { body: input.note, at: now });
    return change.save();
  });
}

/** Assign an incident, or leave it without anyone with `null`. */
export async function assignIncident(
  qb: Quickben,
  id: string,
  assignee: string | null,
  actor: StaffActor,
): Promise<void> {
  const staff = assignee === null ? [] : await stateOf(qb).staff(qb);
  const member = staff.find((candidate) => candidate.id === assignee);
  if (assignee !== null && !member) throw invalid("assignee", "That person is not in support");
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    if (change.incident.assignee === assignee) return;
    const name = member?.name ?? null;
    change
      .set({ assignee, assigneeName: name })
      .log(actor, "assigned", { data: { id: assignee, name } });
  });
}

/** Give the incident to who works on it, when nobody has it. */
export const takeIfFree = ({ incident }: Change, actor: StaffActor) =>
  incident.assignee === null ? { assignee: actor.id, assigneeName: actor.name } : {};

/** Move an open incident. Closing and reopening have their own functions: they need a reason. */
export async function setStatus(
  qb: Quickben,
  id: string,
  status: OpenStatus,
  actor: StaffActor,
): Promise<void> {
  const { reviewMs } = stateOf(qb);
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    if (change.incident.status === status) return;
    const now = new Date();
    const { deadlines } = change.incident;
    change
      .set({
        status,
        deadlines:
          status === "waiting"
            ? startReview(deadlines, reviewMs, now)
            : meetDeadlines(deadlines, now, ["review"]),
        ...(status === "new" ? {} : takeIfFree(change, actor)),
      })
      .log(actor, "status", { data: { status } });
  });
}

export async function setSeverity(
  qb: Quickben,
  id: string,
  severity: Severity,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    if (change.incident.severity === severity) return;
    change.set({ severity }).log(actor, "severity", { data: { severity } });
  });
}

export async function addNote(
  qb: Quickben,
  id: string,
  body: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    change.log(actor, "note", { body });
  });
}

/** Confirm the detected cause, or change it for another of the same process. */
export async function confirmCause(
  qb: Quickben,
  id: string,
  causeId: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    assertOpen(change);
    const { incident } = change;
    const cause = await causeOf(change.qb, causeId);
    if (cause?.process !== incident.process) {
      throw invalid("cause", "No such cause in this process");
    }
    if (cause.unclassified) {
      throw new SupportError("unclassified", "Choose a cause of the catalog, or create one");
    }
    if (incident.confirmedCause === cause.id) return;
    await refuseSecond(change.qb, incident, cause.id);
    const changed = incident.cause !== cause.id;
    if (changed) await applyCause(change, cause);
    change
      .set({ confirmedCause: cause.id })
      .log(actor, "cause", { data: { cause: cause.title, changed } });
  });
}

export async function closeIncident(
  qb: Quickben,
  id: string,
  reason: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    resolveIncident(change, actor, { type: "staff", text: reason }, new Date());
  });
}

export async function openAgain(
  qb: Quickben,
  id: string,
  reason: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    const { incident } = change;
    if (incident.status !== "resolved") return;
    if (isErased(incident)) {
      throw new SupportError("erased", "The person of this incident was erased");
    }
    const cause = await causeOf(change.qb, incident.cause);
    if (!cause) throw new NotFoundError("The cause of the incident does not exist");
    await refuseSecond(change.qb, incident, cause.id);
    reopenIncident(change, { cause, actor, reason, now: new Date() });
    change.set(takeIfFree(change, actor));
  });
}

export interface HandOff {
  readonly resolver: Resolver;
  /** Who, e.g. the name of the provider. */
  readonly name?: string;
  readonly note: string;
}

/** Hand the case over to development or a provider, or take it back with `support`. */
export async function handOff(
  qb: Quickben,
  id: string,
  { resolver, name, note }: HandOff,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    const isBack = resolver === "support";
    const resolverName = isBack || !name ? null : name.trim();
    change
      .set({ level: isBack ? 1 : 2, resolver, resolverName })
      .log(actor, "handoff", { data: { resolver, name: resolverName }, body: note });
  });
}

/** Write down a datum, or clear it with `null`. */
export async function saveDatum(
  qb: Quickben,
  id: string,
  key: string,
  value: string | null,
  actor: StaffActor,
): Promise<void> {
  if (!Object.hasOwn(stateOf(qb).data, key)) throw invalid("key", `No datum "${key}"`);
  if (value && isContact(key)) {
    await setContact(qb, id, { [key]: value }, actor);
    return;
  }
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    const requestedAt = change.incident.data[key]?.requestedAt;
    const datum: Datum = {
      ...(requestedAt ? { requestedAt } : {}),
      ...(value ? { value, source: "staff", providedAt: iso(new Date()) } : {}),
    };
    change
      .set({ data: { ...change.incident.data, [key]: datum } })
      .log(actor, "datum", { data: { key, cleared: value === null } });
  });
}

/** Correct how to reach the person. It wins over the contact of the app from then on. */
export async function setContact(
  qb: Quickben,
  id: string,
  { email, phone }: { readonly email?: string; readonly phone?: string },
  actor: StaffActor,
): Promise<void> {
  const address = email === undefined ? undefined : cleanEmail(email);
  if (address === null) throw invalid("email", "The email is not valid");
  const contact = { ...(address ? { email: address } : {}), ...(phone ? { phone } : {}) };
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    change
      .set({ ...contact, contact: { ...change.incident.contact, ...contact } })
      .log(actor, "contact", { data: { fields: Object.keys(contact) } });
  });
}

export async function readIncidentRecord(qb: Quickben, id: string): Promise<IncidentRecord> {
  return (await loadChange(qb, id)).incident;
}
