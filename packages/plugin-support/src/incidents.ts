import { ForbiddenError, NotFoundError, ValidationError } from "@quickben/core";

import { ensureCatalog } from "./catalog";
import { cleanEmail } from "./channel";
import { CAUSES, INCIDENTS } from "./collections";
import { meetDeadlines, startReview, wroteAfter } from "./deadlines";
import { SupportError } from "./errors";
import { cleanFacts, clockOf, stateOf } from "./options";
import { unclassifiedCode } from "./process";
import { isContact } from "./records";
import {
  applyCause,
  atomic,
  causeOf,
  changeIncident,
  first,
  isErased,
  isLeaving,
  openIncident,
  openKeyOf,
  reopenIncident,
  resolveIncident,
  severityFields,
} from "./store";
import { iso } from "./time";

import type { Review } from "./deadlines";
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

function assertOpen({ incident }: Change): void {
  if (incident.status === "resolved") {
    throw new SupportError("resolved", "The incident is closed. Reopen it first");
  }
}

/** `wroteAt` is the last message that who does it has seen. */
export function assertRead({ incident }: Change, wroteAt?: string | null): void {
  if (wroteAfter(incident.deadlines, wroteAt)) {
    throw new SupportError("wrote_again", "The person wrote, and waits for an answer");
  }
}

export function assertKnown(incident: IncidentRecord): void {
  if (isErased(incident)) {
    throw new SupportError("erased", "The person of this incident was erased");
  }
}

export async function refuseSecond(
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

/** Nobody waits for an answer in a case about the app: its first deadline is to take it. */
const takenDeadlines = ({ qb, incident }: Change, now: Date) =>
  stateOf(qb).processes.get(incident.process)?.system
    ? meetDeadlines(incident.deadlines, now, ["firstResponse"])
    : incident.deadlines;

/** An agent takes an incident for themselves, and leaves their own. A lead decides about all. */
function assertAssigns({ incident }: Change, assignee: string | null, actor: StaffActor): void {
  const isOwn = assignee === actor.id || (assignee === null && incident.assignee === actor.id);
  if (actor.level !== "lead" && !isOwn) {
    throw new ForbiddenError("Only a lead assigns the incidents of other people");
  }
}

/** Assign an incident, or leave it without anyone with `null`. A new one is then in progress. */
export async function assignIncident(
  qb: Quickben,
  id: string,
  assignee: string | null,
  actor: StaffActor,
): Promise<void> {
  const team = assignee === null ? [] : await stateOf(qb).team(qb);
  const member = team.find((candidate) => candidate.id === assignee);
  if (assignee !== null && !member) throw invalid("assignee", "That person is not in support");
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    if (change.incident.assignee === assignee) return;
    assertAssigns(change, assignee, actor);
    const name = member?.name ?? null;
    if (member) {
      const { status } = change.incident;
      change.set({
        status: status === "new" ? "in_progress" : status,
        deadlines: takenDeadlines(change, new Date()),
      });
    }
    change
      .set({ assignee, assigneeName: name })
      .log(actor, "assigned", { data: { id: assignee, name } });
  });
}

export const takeIfFree = ({ incident }: Change, actor: StaffActor) =>
  incident.assignee === null ? { assignee: actor.id, assigneeName: actor.name } : {};

/**
 * Move an open incident. A new one has nobody. Closing and reopening have their own functions:
 * they need a reason. Waiting for a person who wrote after `wroteAt` is refused.
 */
export async function setStatus(
  qb: Quickben,
  id: string,
  status: OpenStatus,
  actor: StaffActor,
  wroteAt?: string | null,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    assertOpen(change);
    if (change.incident.status === status) return;
    if (status === "new" && change.incident.assignee) assertAssigns(change, null, actor);
    if (status === "waiting") assertRead(change, wroteAt);
    const now = new Date();
    const deadlines = status === "new" ? change.incident.deadlines : takenDeadlines(change, now);
    change
      .set({
        status,
        deadlines:
          status === "waiting"
            ? startReview(meetDeadlines(deadlines, now, ["response"]), now, clockOf(qb))
            : meetDeadlines(deadlines, now, ["review"]),
        ...(status === "new" ? { assignee: null, assigneeName: null } : takeIfFree(change, actor)),
      })
      .log(actor, "status", { data: { status } });
  });
}

/** Choose when to look again at an incident that waits for the person. */
export async function setReview(
  qb: Quickben,
  id: string,
  review: Review,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    const { status, deadlines } = change.incident;
    if (status !== "waiting") throw new SupportError("not_waiting", "It waits for nobody");
    change
      .set({ deadlines: startReview(deadlines, new Date(), clockOf(qb), review) })
      .log(actor, "review", { data: { review } });
  });
}

export async function setSeverity(
  qb: Quickben,
  id: string,
  severity: Severity,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    assertOpen(change);
    if (change.incident.severity === severity) return;
    const cause = await causeOf(change.qb, change.incident.cause);
    change
      .set(severityFields(change, severity, cause))
      .log(actor, "severity", { data: { severity } });
  });
}

export async function addNote(
  qb: Quickben,
  id: string,
  body: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, (change) => {
    assertKnown(change.incident);
    change.log(actor, "note", { body });
  });
}

/** Confirm the detected cause, or change it. A cause of another process moves the incident there. */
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
    if (!cause || !stateOf(qb).processes.has(cause.process))
      throw invalid("cause", "No such cause");
    if (cause.unclassified) {
      throw new SupportError("unclassified", "Choose a cause of the catalog, or create one");
    }
    if (incident.confirmedCause === cause.id) return;
    await refuseSecond(change.qb, { ...incident, process: cause.process }, cause.id);
    const changed = incident.cause !== cause.id;
    if (changed) applyCause(change, cause);
    change
      .set({ confirmedCause: cause.id })
      .log(actor, "cause", { data: { cause: cause.title, changed } });
  });
}

/** Close an incident. Refused when the person wrote after `wroteAt` and has no answer. */
export async function closeIncident(
  qb: Quickben,
  id: string,
  reason: string,
  actor: StaffActor,
  wroteAt?: string | null,
): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    assertOpen(change);
    assertRead(change, wroteAt);
    const now = new Date();
    if (await isLeaving(change.qb, id, now)) {
      throw new SupportError("sending", "A message of this incident is on its way out");
    }
    resolveIncident(change, actor, { type: "staff", text: reason }, now);
  });
}

export async function openAgain(
  qb: Quickben,
  id: string,
  reason: string,
  actor: StaffActor,
): Promise<void> {
  await changeIncident(qb, id, async (change) => {
    if (change.incident.status !== "resolved") return;
    const cause = await assertReopens(change);
    reopenIncident(change, { cause, actor, reason, now: new Date() });
    change.set(takeIfFree(change, actor));
  });
}

/** Refuses a closed incident that cannot open again. Returns its cause. */
export async function assertReopens({ qb, incident }: Change): Promise<CauseRecord> {
  assertKnown(incident);
  const cause = await causeOf(qb, incident.cause);
  if (!cause) throw new NotFoundError("The cause of the incident does not exist");
  await refuseSecond(qb, incident, cause.id);
  return cause;
}

export interface HandOff {
  readonly resolver: Resolver;
  /** Who, e.g. the name of the provider. */
  readonly name?: string;
  readonly note?: string;
}

/** Hand the case over to development or a provider, or take it back with `support`. */
export async function handOff(
  qb: Quickben,
  id: string,
  { resolver, name, note = "" }: HandOff,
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

/** Write down a datum, or a variable of the messages, or clear it with `null`. */
export async function saveDatum(
  qb: Quickben,
  id: string,
  key: string,
  value: string | null,
  actor: StaffActor,
): Promise<void> {
  const { data, variables } = stateOf(qb);
  if (![data, variables].some((known) => Object.hasOwn(known, key))) {
    throw invalid("key", `No datum "${key}"`);
  }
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
