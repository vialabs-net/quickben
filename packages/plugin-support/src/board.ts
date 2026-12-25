import { dateInTimeZone, NotFoundError, zonedTimeToUtc } from "@quickben/core";

import { CAUSES, EVENTS, INCIDENTS } from "./collections";
import { currentDeadline, reviewAt, reviews } from "./deadlines";
import { emailColor } from "./email";
import { workdayMinutes } from "./hours";
import { textToDocument } from "./message";
import { cleanFacts, clockOf, isDefined, stateOf, timeZoneOf } from "./options";
import { isContact } from "./records";
import { readDraft, readFailed, variablesOf } from "./replies";
import { all, first, system } from "./store";

import type { Named, SupportState } from "./options";
import type { Subject } from "./process";
import type { CauseRecord, Deadline, DeadlineKind, EventRecord, IncidentRecord } from "./records";
import type { Board, IncidentDetail, SupportOptionsData } from "./schemas";
import type { LocalizedText, Quickben, QuickbenUser } from "@quickben/core";

/** Most incidents a board shows. */
const BOARD_LIMIT = 1000;
const RELATED_LIMIT = 10;

export async function userName(qb: Quickben, user: QuickbenUser): Promise<string> {
  const member = (await stateOf(qb).staff(qb)).find(({ id }) => id === user.id);
  return member?.name ?? user.email ?? user.id;
}

const namesOf = (names: Readonly<Record<string, LocalizedText | Named>> = {}) =>
  Object.fromEntries(
    Object.entries(names).map(([key, name]) => {
      const { label, icon = null } = isDefined(name) ? name : { label: name };
      return [key, { label, icon }];
    }),
  );

/** The address of a person of support, for the test messages. */
export async function userEmail(qb: Quickben, user: QuickbenUser): Promise<string | null> {
  if (user.email) return user.email;
  return (await stateOf(qb).staff(qb)).find(({ id }) => id === user.id)?.email ?? null;
}

/** What the screens need to know about this app. */
export async function readOptions(qb: Quickben, user: QuickbenUser): Promise<SupportOptionsData> {
  const state = stateOf(qb);
  const entries = <T>(record: Readonly<Record<string, T>>) => Object.entries(record);
  return {
    user: {
      id: user.id,
      name: await userName(qb, user),
      email: await userEmail(qb, user),
    },
    detector: state.detector,
    processes: [...state.processes.values()].map(({ id, label, board, system, steps }) => ({
      id,
      label,
      board: board ?? "status",
      system: system ?? false,
      steps: steps.map(({ id: step, label: name, rule = null, hidden = false }) => ({
        id: step,
        label: name,
        rule,
        hidden,
      })),
    })),
    staff: (await state.staff(qb)).map(({ id, name }) => ({ id, name })),
    data: entries(state.data).map(([key, { label, ask = null }]) => ({ key, label, ask })),
    facts: entries(state.facts).map(([key, fact]) => ({
      key,
      label: fact.label,
      values: namesOf(fact.values),
      card: fact.card ?? false,
      filter: fact.filter ?? false,
      section: fact.section ?? null,
    })),
    origins: namesOf(state.origins),
    variables: entries(state.variables).map(([key, { label }]) => ({ key, label })),
    links: state.links.map(({ label, url }) => ({ label, url })),
    workday: state.workingHours ? workdayMinutes(state.workingHours) : null,
    terms: state.terms,
    closing: state.closing
      ? { subject: state.closing.subject, body: textToDocument(state.closing.text) }
      : null,
    channels: [...state.channels.values()].map(({ id, label, format, group = false, notice }) => ({
      id,
      label,
      format,
      group,
      notice: notice?.(qb) ?? null,
    })),
    people: state.people !== undefined,
    images: imagesEnabled(qb),
    brand: { name: state.brand.name, color: emailColor(state.brand) },
  };
}

export const imagesEnabled = (qb: Quickben): boolean =>
  stateOf(qb).images !== undefined && qb.config.storage !== undefined;

const factsOf = (state: SupportState, facts: IncidentRecord["facts"]) => ({
  ...cleanFacts(state, facts),
});

function cardOf(
  state: SupportState,
  incident: IncidentRecord,
  cause: CauseRecord | undefined,
  now: Date,
) {
  const { status, deadlines, assignee, assigneeName } = incident;
  const facts = factsOf(state, incident.facts);
  return {
    id: incident.id,
    number: incident.number,
    process: incident.process,
    step: incident.step,
    status,
    severity: incident.severity,
    level: incident.level,
    resolver: incident.resolver,
    resolverName: incident.resolverName,
    summary: incident.summary,
    cause: {
      id: incident.cause,
      title: cause?.title ?? "",
      unclassified: cause?.unclassified ?? false,
      confirmed: incident.confirmedCause !== null,
    },
    name: incident.name,
    email: incident.email,
    origin: incident.origin,
    facts,
    warnings: Object.entries(facts).flatMap(([key, value]) => {
      const warning = value ? state.facts[key]?.warn?.(value, facts) : null;
      return warning ? [{ key, label: warning.label, hint: warning.hint ?? null }] : [];
    }),
    undelivered: incident.undelivered,
    closedAlone: incident.resolution?.type === "done",
    assignee: assignee === null ? null : { id: assignee, name: assigneeName },
    deadline: currentDeadline(status, deadlines, now),
    openedAt: incident.openedAt,
    updatedAt: incident.updatedAt,
    resolvedAt: incident.resolvedAt,
    reopened: incident.reopened,
  };
}

type CardData = ReturnType<typeof cardOf>;

/** What is due first on top; what is resolved, latest first. */
function byUrgency(a: CardData, b: CardData): number {
  if (a.resolvedAt && b.resolvedAt) return b.resolvedAt.localeCompare(a.resolvedAt);
  return (a.deadline?.dueAt ?? "9").localeCompare(b.deadline?.dueAt ?? "9");
}

/** Open incidents of every process and the ones resolved today. The screens filter them. */
export async function readBoard(qb: Quickben, now = new Date()): Promise<Board> {
  const state = stateOf(qb);
  const timeZone = timeZoneOf(qb);
  const today = zonedTimeToUtc(dateInTimeZone(now, timeZone), timeZone);
  const where = {
    process: { in: [...state.processes.keys()] },
    or: [{ status: { ne: "resolved" } }, { resolvedAt: { gte: today ?? now.toISOString() } }],
  };
  const [incidents, causes, total] = await Promise.all([
    all<IncidentRecord>(qb, INCIDENTS, { where, sort: "-openedAt", limit: BOARD_LIMIT }),
    all<CauseRecord>(qb, CAUSES, { select: ["title", "unclassified"] }),
    qb.count(INCIDENTS, { where }, system),
  ]);
  const causeById = new Map(causes.map((cause) => [cause.id, cause]));
  return {
    incidents: incidents
      .map((incident) => ({
        ...cardOf(state, incident, causeById.get(incident.cause), now),
        terms: [incident.phone, ...Object.values(incident.data).map(({ value }) => value)].filter(
          (term) => typeof term === "string",
        ),
      }))
      .sort(byUrgency),
    total,
  };
}

const subjectOf = ({ subject, person, origin, name, email, phone }: IncidentRecord): Subject => ({
  key: subject,
  person,
  origin,
  name,
  email,
  phone,
});

async function stepsOf(qb: Quickben, incident: IncidentRecord): Promise<IncidentDetail["steps"]> {
  const process = stateOf(qb).processes.get(incident.process);
  if (!process) return [];
  const reached = (await process.progress?.(subjectOf(incident), qb)) ?? {};
  const position = process.steps.findIndex(({ id }) => id === incident.step);
  return process.steps.map(({ id, label }, index) => {
    const isCurrent = index === position;
    const isDone = Boolean(reached[id]) || (position >= 0 && index < position);
    const other = isDone ? "done" : "pending";
    const at = reached[id]?.toISOString() ?? (isCurrent ? incident.stepSince : null);
    return { id, label, state: isCurrent ? "current" : other, at };
  });
}

function dataOf(state: SupportState, incident: IncidentRecord, required: readonly string[]) {
  const keys = Object.keys({ ...state.data, ...state.variables }).filter(
    (key) =>
      (required.includes(key) || Object.hasOwn(incident.data, key)) &&
      !(isContact(key) && incident[key]),
  );
  return keys.map((key) => {
    const datum = incident.data[key];
    return {
      key,
      required: required.includes(key),
      value: datum?.value ?? null,
      source: datum?.source ?? null,
      note: datum?.note ?? null,
      requestedAt: datum?.requestedAt ?? null,
      providedAt: datum?.providedAt ?? null,
    };
  });
}

async function relatedOf(qb: Quickben, where: object) {
  const rows = await all<IncidentRecord>(qb, INCIDENTS, {
    where,
    sort: "-openedAt",
    limit: RELATED_LIMIT,
  });
  const causes = await all<CauseRecord>(qb, CAUSES, {
    where: { id: { in: [...new Set(rows.map(({ cause }) => cause))] } },
  });
  const titles = new Map(causes.map(({ id, title }) => [id, title]));
  return rows.map(({ id, number, process, status, cause, name, email, openedAt }) => ({
    id,
    number,
    process,
    status,
    cause: titles.get(cause) ?? "",
    name,
    email,
    openedAt,
  }));
}

function othersWhere({ id, subject, person }: IncidentRecord) {
  return {
    id: { ne: id },
    or: [{ subject: { eq: subject } }, ...(person ? [{ person: { eq: person } }] : [])],
  };
}

async function channelsOf(qb: Quickben, incident: IncidentRecord) {
  const { channels } = stateOf(qb);
  return Promise.all(
    [...channels.values()].map(async ({ id, availability }) => {
      const state = await availability(incident, qb);
      return state.available
        ? { id, address: state.address, reason: null }
        : { id, address: null, reason: state.reason };
    }),
  );
}

function relatedLinkOf(qb: Quickben, { related }: IncidentRecord): IncidentDetail["related"] {
  if (!related) return null;
  const { relatedLink } = stateOf(qb);
  if (!relatedLink) return { ...related, href: null, label: null };
  const link = relatedLink(related, qb);
  return link && { ...related, ...link };
}

async function personOf(qb: Quickben, incident: IncidentRecord): Promise<IncidentDetail["person"]> {
  const found = await stateOf(qb).people?.describe?.(subjectOf(incident), qb);
  return {
    href: found?.href ?? null,
    lines: (found?.lines ?? []).map(({ label, value, note = null, section = null }) => ({
      label,
      value,
      note,
      section,
    })),
  };
}

const deadlinesOf = ({ deadlines }: IncidentRecord): IncidentDetail["deadlines"] =>
  (Object.entries(deadlines) as [DeadlineKind, Deadline][]).map(
    ([kind, { dueAt, metAt = null, missedAt = null }]) => ({ kind, dueAt, metAt, missedAt }),
  );

/** One incident with everything its page shows. `user` is who reads it: it includes their draft. */
export async function readIncident(
  qb: Quickben,
  id: string,
  user: { readonly id: string; readonly name: string },
  now = new Date(),
): Promise<IncidentDetail> {
  const state = stateOf(qb);
  const incident = await first<IncidentRecord>(qb, INCIDENTS, { id: { eq: id } });
  if (!incident) throw new NotFoundError("The incident does not exist");
  const sameCause = {
    cause: { eq: incident.cause },
    id: { ne: id },
    status: { ne: "resolved" },
  };
  const [cause, detected, events, steps, same, sameCount, others, channels, person, draft, failed] =
    await Promise.all([
      first<CauseRecord>(qb, CAUSES, { id: { eq: incident.cause } }),
      incident.detectedCause === null
        ? null
        : first<CauseRecord>(qb, CAUSES, { id: { eq: incident.detectedCause } }),
      all<EventRecord>(qb, EVENTS, {
        where: { incident: { eq: id }, type: { ne: "sending" } },
        sort: "at",
      }),
      stepsOf(qb, incident),
      relatedOf(qb, sameCause),
      qb.count(INCIDENTS, { where: sameCause }, system),
      relatedOf(qb, othersWhere(incident)),
      channelsOf(qb, incident),
      personOf(qb, incident),
      readDraft(qb, id, user.id),
      readFailed(qb, incident),
    ]);
  const card = cardOf(state, incident, cause ?? undefined, now);
  return {
    ...card,
    cause: {
      ...card.cause,
      code: cause?.code ?? "",
      explanation: cause?.explanation ?? null,
      knownSolution: cause?.knownSolution ?? null,
      replies: [...(cause?.replies ?? [])],
    },
    detectedCause: detected && { id: detected.id, title: detected.title },
    phone: incident.phone,
    person,
    openedFacts: factsOf(state, incident.openedFacts),
    related: relatedLinkOf(qb, incident),
    resolution: incident.resolution,
    steps,
    deadlines: deadlinesOf(incident),
    reviews: reviews.map((review) => ({
      review,
      at: reviewAt(review, now, clockOf(qb)).toISOString(),
    })),
    data: dataOf(state, incident, cause?.requiredData ?? []),
    events: events
      .toSorted((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
      .map(({ id: event, type, actor, actorName, data, body, at }) => ({
        id: event,
        type,
        actor,
        actorName,
        data: { ...data },
        body,
        at,
      })),
    sameCause: { count: sameCount, incidents: same },
    otherIncidents: others,
    channels,
    variables: { ...variablesOf(qb, incident, user.name) },
    draft,
    failed,
  };
}
