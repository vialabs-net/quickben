import { dateInTimeZone, NotFoundError, zonedTimeToUtc } from "@quickben/core";
import { emailColor, textToDocument } from "@quickben/plugin-templates/email";

import { CAUSES, EVENTS, INCIDENTS } from "./collections";
import { currentDeadline, isPending, reviewAt, reviews } from "./deadlines";
import { workdayMinutes } from "./hours";
import { cleanFacts, clockOf, isDefined, isSender, memberOf, stateOf, timeZoneOf } from "./options";
import { deadlineKinds, isContact } from "./records";
import { readDraft, readFailed, variablesOf } from "./replies";
import { all, first, ofSame, system } from "./store";

import type { Named, SupportState } from "./options";
import type { Related, Subject } from "./process";
import type { CauseRecord, EventRecord, IncidentRecord } from "./records";
import type { Board, IncidentDetail, SupportOptionsData, TeamLoad } from "./schemas";
import type { LocalizedText, Quickben, QuickbenUser } from "@quickben/core";

const BOARD_LIMIT = 1000;
/** After every date: first the open ones, then the resolved ones. */
const LAST = { open: "9", resolved: "99" };
const RELATED_LIMIT = 10;

const namesOf = (names: Readonly<Record<string, LocalizedText | Named>> = {}) =>
  Object.fromEntries(
    Object.entries(names).map(([key, name]) => {
      const { label, icon = null } = isDefined(name) ? name : { label: name };
      return [key, { label, icon }];
    }),
  );

export async function readOptions(qb: Quickben, user: QuickbenUser): Promise<SupportOptionsData> {
  const state = stateOf(qb);
  const entries = <T>(record: Readonly<Record<string, T>>) => Object.entries(record);
  const { id: userId, name: userName, email = null, level } = await memberOf(qb, user);
  return {
    user: { id: userId, name: userName, email, level },
    detector: state.detector,
    processes: [...state.processes.values()].map(({ id, label, board, system, steps }) => ({
      id,
      label,
      board: board ?? "status",
      system: system ?? false,
      steps: steps.map(({ id: step, label: name, rule = null, last = false }) => ({
        id: step,
        label: name,
        rule,
        last,
      })),
    })),
    team: (await state.team(qb)).map(({ id, name }) => ({ id, name })),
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
    variables: entries(state.variables).map(([key, variable]) => ({
      key,
      label: variable.label,
      sender: isSender(key, variable),
    })),
    links: state.links.map(({ label, url }) => ({ label, url })),
    workday: state.workingHours ? workdayMinutes(state.workingHours) : null,
    terms: state.terms,
    closing: state.closing
      ? { subject: state.closing.subject, body: textToDocument(state.closing.text) }
      : null,
    channels: [...state.channels.values()].map(
      ({ id, label, format, group = false, answersOnly = false, notice }) => ({
        id,
        label,
        format,
        group,
        answersOnly,
        notice: notice?.(qb) ?? null,
      }),
    ),
    people: state.people !== undefined,
    images: state.images !== undefined,
    brand: { name: state.brand.name, color: emailColor(state.brand) },
  };
}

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
    wroteAt: isPending(deadlines.response) ? (deadlines.response?.startedAt ?? null) : null,
    closedAlone: incident.resolution?.type === "done",
    assignee: assignee === null ? null : { id: assignee, name: assigneeName },
    deadline: currentDeadline(status, deadlines, now),
    openedAt: incident.openedAt,
    updatedAt: incident.updatedAt,
    resolvedAt: incident.resolvedAt,
    reopened: incident.reopened,
  };
}

/**
 * Open incidents of every process and the ones resolved today, at most 1000: the ones due first.
 * The screens filter and sort them.
 */
export async function readBoard(qb: Quickben, now = new Date()): Promise<Board> {
  const state = stateOf(qb);
  const timeZone = timeZoneOf(qb);
  const today = zonedTimeToUtc(dateInTimeZone(now, timeZone), timeZone);
  const where = {
    process: { in: [...state.processes.keys()] },
    or: [{ status: { ne: "resolved" } }, { resolvedAt: { gte: today ?? now.toISOString() } }],
  };
  const [every, causes] = await Promise.all([
    all<IncidentRecord>(qb, INCIDENTS, { where, select: ["status", "deadlines"] }),
    all<CauseRecord>(qb, CAUSES, { select: ["title", "unclassified"] }),
  ]);
  const urgent = every
    .map(({ id, status, deadlines }) => ({
      id,
      dueAt:
        currentDeadline(status, deadlines, now)?.dueAt ??
        LAST[status === "resolved" ? "resolved" : "open"],
    }))
    .toSorted((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, BOARD_LIMIT);
  const incidents = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { id: { in: urgent.map(({ id }) => id) } },
    sort: "-openedAt",
  });
  const causeById = new Map(causes.map((cause) => [cause.id, cause]));
  return {
    incidents: incidents.map((incident) => ({
      ...cardOf(state, incident, causeById.get(incident.cause), now),
      terms: [incident.phone, ...Object.values(incident.data).map(({ value }) => value)].filter(
        (term) => typeof term === "string",
      ),
    })),
    total: every.length,
  };
}

/** The open and the overdue incidents of each person of the team, and at the end, of nobody. */
export async function readTeam(qb: Quickben, now = new Date()): Promise<TeamLoad> {
  const { processes, team } = stateOf(qb);
  const where = { process: { in: [...processes.keys()] }, status: { ne: "resolved" } };
  const select = ["status", "deadlines", "assignee", "assigneeName"];
  const [members, open] = await Promise.all([
    team(qb),
    all<IncidentRecord>(qb, INCIDENTS, { where, select }),
  ]);
  const names = new Map([
    // Someone who left the team can still have cases.
    ...open.flatMap(({ assignee, assigneeName }) => (assignee ? [[assignee, assigneeName]] : [])),
    ...members.map(({ id, name }) => [id, name]),
  ] as [string, string | null][]);
  const loadOf = (id: string | null, name: string | null) => {
    const own = open.filter(({ assignee }) => assignee === id);
    const late = own.filter((row) => currentDeadline(row.status, row.deadlines, now)?.overdue);
    return { id, name, open: own.length, overdue: late.length };
  };
  const people = [...names]
    .map(([id, name]) => loadOf(id, name))
    .toSorted((a, b) => b.overdue - a.overdue || b.open - a.open);
  return { people: [...people, loadOf(null, null)] };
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

function dataOf(
  qb: Quickben,
  incident: IncidentRecord,
  required: readonly string[],
  viewer: QuickbenUser,
) {
  const state = stateOf(qb);
  const keys = Object.keys({ ...state.data, ...state.variables }).filter(
    (key) =>
      (required.includes(key) || Object.hasOwn(incident.data, key)) &&
      !(isContact(key) && incident[key]),
  );
  const none = { value: null, source: null, note: null, requestedAt: null, providedAt: null };
  return keys.map((key) => {
    const { related, ...datum } = incident.data[key] ?? {};
    return {
      ...none,
      ...datum,
      key,
      required: required.includes(key),
      href: relatedLinkOf(qb, related, viewer)?.href ?? null,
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

/** The last cases of a person, newest first, for their page in the app. `person` is the id of `subject.person`. */
export const casesOf = (qb: Quickben, person: string) => relatedOf(qb, { person: { eq: person } });

const othersWhere = ({ id, subject, person }: IncidentRecord) => ({
  id: { ne: id },
  ...ofSame(subject, person),
});

async function channelsOf(qb: Quickben, incident: IncidentRecord) {
  const { channels } = stateOf(qb);
  return Promise.all(
    [...channels.values()].map(async ({ id, availability }) => {
      const state = await availability(incident, qb);
      return state.available
        ? { id, address: state.address, reason: null, until: state.until ?? null }
        : { id, address: null, reason: state.reason, until: null };
    }),
  );
}

function relatedLinkOf(
  qb: Quickben,
  related: Related | null | undefined,
  viewer: QuickbenUser,
): IncidentDetail["related"] {
  if (!related) return null;
  const { relatedLink } = stateOf(qb);
  if (!relatedLink) return { ...related, href: null, label: null };
  const link = relatedLink(related, qb, viewer);
  return link && { ...related, ...link };
}

async function personOf(
  qb: Quickben,
  incident: IncidentRecord,
  viewer: QuickbenUser,
): Promise<IncidentDetail["person"]> {
  const found = await stateOf(qb).people?.describe?.(subjectOf(incident), qb, viewer);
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
  deadlineKinds.flatMap((kind) => {
    const deadline = deadlines[kind];
    // One answer at a time: the one to their last message.
    if (kind === "firstResponse" && deadline?.metAt && deadlines.response) return [];
    if (!deadline) return [];
    const { dueAt, metAt = null, missedAt = null } = deadline;
    return [{ kind, dueAt, metAt, missedAt }];
  });

/** One incident with everything its page shows. `user` is who reads it: it includes their draft. */
export async function readIncident(
  qb: Quickben,
  id: string,
  user: QuickbenUser,
  now = new Date(),
): Promise<IncidentDetail> {
  const state = stateOf(qb);
  const { name: sender } = await memberOf(qb, user);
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
        sort: ["at", "key"],
      }),
      stepsOf(qb, incident),
      relatedOf(qb, sameCause),
      qb.count(INCIDENTS, { where: sameCause }, system),
      relatedOf(qb, othersWhere(incident)),
      channelsOf(qb, incident),
      personOf(qb, incident, user),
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
    related: relatedLinkOf(qb, incident.related, user),
    resolution: incident.resolution,
    steps,
    deadlines: deadlinesOf(incident),
    reviews: reviews.map((review) => ({
      review,
      at: reviewAt(review, now, clockOf(qb)).toISOString(),
    })),
    data: dataOf(qb, incident, cause?.requiredData ?? [], user),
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
    variables: { ...variablesOf(qb, incident, sender) },
    draft,
    failed,
  };
}
