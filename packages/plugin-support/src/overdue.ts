/** Emails to the team about the deadlines that passed. Nobody else gets them. */
import { ConfigError, localize } from "@quickben/core";
import { renderEmail } from "@quickben/plugin-templates/email";

import { cleanEmail } from "./channel";
import { CAUSES, INCIDENTS } from "./collections";
import { entriesOf } from "./deadlines";
import { report } from "./errors";
import { stateOf, timeZoneOf } from "./options";
import { all, changeIncident, LEAVING_MS } from "./store";
import { before, iso } from "./time";

import type { TeamMember } from "./options";
import type { CauseRecord, Deadline, Deadlines, IncidentRecord } from "./records";
import type { Quickben } from "@quickben/core";
import type { Block } from "@quickben/plugin-templates/email";

/** The leads hear about every incident, and an agent about their own. */
const hears = ({ id, level, email }: TeamMember, assignee: string | null): boolean =>
  (level === "lead" || id === assignee) && cleanEmail(email) !== null;

/** Who has to know that a deadline of an incident passed. */
export async function listenersOf(
  qb: Quickben,
): Promise<(incident: IncidentRecord) => Deadline["tell"]> {
  const state = stateOf(qb);
  if (!state.overdueEmails) return () => undefined;
  const team = await state.team(qb);
  return ({ assignee }) =>
    Object.fromEntries(
      team.filter((member) => hears(member, assignee)).map(({ id }) => [id, null]),
    );
}

/** Change what is known about each email. `undefined` forgets it. */
const withTell = (
  deadlines: Deadlines,
  next: (person: string, since: string | null) => string | null | undefined,
): Deadlines =>
  Object.fromEntries(
    entriesOf(deadlines).map(([kind, deadline]) => {
      const tell = Object.entries(deadline.tell ?? {}).flatMap(([person, since]) => {
        const value = next(person, since);
        return value === undefined ? [] : [[person, value] as const];
      });
      return [kind, deadline.tell ? { ...deadline, tell: Object.fromEntries(tell) } : deadline];
    }),
  );

const waitingIn = (deadlines: Deadlines) =>
  entriesOf(deadlines).flatMap(([, { dueAt, metAt, tell = {} }]) =>
    metAt ? [] : Object.entries(tell).map(([person, since]) => ({ person, since, dueAt })),
  );

/**
 * Take the emails about one incident, so that another run does not send them too. The ones of a
 * run that stopped are free again after a while.
 */
const claim = (qb: Quickben, id: string, team: ReadonlyMap<string, TeamMember>, now: Date) =>
  changeIncident(qb, id, (change) => {
    const { status, assignee, deadlines } = change.incident;
    const stopped = iso(before(now, LEAVING_MS));
    const free = waitingIn(deadlines).filter(({ person, since }) => {
      const member = team.get(person);
      return member && hears(member, assignee) && (since === null || since <= stopped);
    });
    const [first] = free.toSorted((a, b) => a.dueAt.localeCompare(b.dueAt));
    if (status === "resolved" || !first) return null;
    const people = new Set(free.map(({ person }) => person));
    change.set({
      deadlines: withTell(deadlines, (person, since) => (people.has(person) ? iso(now) : since)),
    });
    return { incident: change.incident, dueAt: first.dueAt, people };
  });

const texts = {
  one: { en: "1 overdue case", es: "1 caso vencido" },
  many: { en: "overdue cases", es: "casos vencidos" },
  due: { en: "Due", es: "Venció" },
  assignee: { en: "Assigned to", es: "Responsable" },
  nobody: { en: "nobody", es: "nadie" },
  open: { en: "Open the case", es: "Abrir el caso" },
};

const caseBlocks = (
  title: string,
  details: readonly string[],
  button: { readonly label: string; readonly href: string },
): Block[] => [
  {
    type: "paragraph",
    content: [
      { type: "text", text: title, marks: [{ type: "bold" }] },
      { type: "text", text: `\n${details.join("\n")}` },
    ],
  },
  { type: "button", attrs: button },
];

/**
 * One email for each person, with every incident they were not told about. The emails that did not
 * leave go in the next run. Returns how many left.
 */
export async function tellTeam(qb: Quickben, now: Date): Promise<number> {
  const { overdueEmails, brand, processes, team: readTeam } = stateOf(qb);
  if (!overdueEmails) return 0;
  const adapter = overdueEmails.email ?? qb.config.email;
  if (!adapter) throw new ConfigError("support: overdueEmails has no email adapter to send with");
  const team = new Map((await readTeam(qb)).map((member) => [member.id, member]));
  const open = await all<IncidentRecord>(qb, INCIDENTS, {
    where: { process: { in: [...processes.keys()] }, status: { ne: "resolved" } },
    select: ["deadlines"],
  });
  const claimed = [];
  for (const { id, deadlines } of open) {
    const taken = waitingIn(deadlines).length > 0 && (await claim(qb, id, team, now));
    if (taken) claimed.push(taken);
  }
  const causes = await all<CauseRecord>(qb, CAUSES, { select: ["title"] });
  const titles = new Map(causes.map(({ id, title }) => [id, title]));
  const say = (key: keyof typeof texts) => localize(texts[key], brand.lang);
  // Without the signature and the last line, which are for the people of the cases.
  const look = { name: brand.name, color: brand.color, lang: brand.lang };
  const date = new Intl.DateTimeFormat(brand.lang, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timeZoneOf(qb),
  });
  const lines = claimed
    .toSorted((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map(({ incident, dueAt, people }) => {
      const { id, number, name, email, cause, assignee, assigneeName } = incident;
      const url = `${overdueEmails.url.replace(/\/$/, "")}/incidents/${id}`;
      const title = [`#${String(number)}`, name ?? email].filter(Boolean).join(" ");
      const details = [
        titles.get(cause) ?? "",
        `${say("due")}: ${date.format(new Date(dueAt))}`,
        `${say("assignee")}: ${assignee === null ? say("nobody") : (assigneeName ?? assignee)}`,
      ].filter(Boolean);
      return {
        people,
        text: [title, ...details, url].join("\n"),
        blocks: caseBlocks(title, details, { label: say("open"), href: url }),
      };
    });
  const people = new Set(claimed.flatMap((entry) => [...entry.people]));
  const failed = new Set<string>();
  for (const person of people) {
    const own = lines.filter((entry) => entry.people.has(person));
    const subject = own.length === 1 ? say("one") : `${String(own.length)} ${say("many")}`;
    const content = own.flatMap(({ blocks }) => blocks);
    const result = await adapter.send({
      to: team.get(person)?.email ?? "",
      subject,
      text: own.map(({ text }) => text).join("\n\n"),
      // Mail on the iPhone can show an email that only has text with the wrong characters.
      html: renderEmail({ subject, body: { type: "doc", content } }, {}, look).html,
      headers: { "Auto-Submitted": "auto-generated" },
    });
    if (result.status === "sent") continue;
    failed.add(person);
    report("an email about overdue cases did not leave", result.detail);
  }
  for (const { incident } of claimed) {
    await changeIncident(qb, incident.id, (change) => {
      const deadlines = withTell(change.incident.deadlines, (person, since) => {
        if (since !== iso(now)) return since;
        return failed.has(person) ? null : undefined;
      });
      change.set({ deadlines });
    });
  }
  return people.size - failed.size;
}
