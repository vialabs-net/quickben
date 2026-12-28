import { ConfigError, ForbiddenError, isTimeZone, pluginState } from "@quickben/core";

import { cleanEmail, emailChannel } from "./channel";
import { areValid, dueAfter, workdayMinutes } from "./hours";
import { minutes } from "./time";

import type { Channel } from "./channel";
import type { Clock, Terms } from "./deadlines";
import type { WorkingHours } from "./hours";
import type {
  Facts,
  Related,
  ReplySeed,
  Severity,
  Subject,
  SubjectWithFacts,
  SupportProcess,
} from "./process";
import type { IncidentRecord } from "./records";
import type {
  EmailAdapter,
  InboundEmail,
  LocalizedText,
  Quickben,
  QuickbenConfig,
  QuickbenUser,
} from "@quickben/core";
import type { FileLibrary } from "@quickben/plugin-files";
import type { EmailBrand } from "@quickben/plugin-templates/email";

/** Icons an origin or the value of a fact can have. */
export const supportIcons = [
  "android",
  "apple",
  "mail",
  "monitor",
  "phone",
  "server",
  "smartphone",
  "store",
  "whatsapp",
] as const;
export type SupportIcon = (typeof supportIcons)[number];

/** A name with an icon. */
export interface Named {
  readonly label: LocalizedText;
  readonly icon?: SupportIcon;
}

/** What support has to see on the card, e.g. `Old app 2.0`. `hint` shows on hover. */
export interface Warning {
  readonly label: LocalizedText;
  readonly hint?: LocalizedText;
}

/** A fact of the context of a case: where it comes from. */
export interface FactDefinition {
  readonly label: LocalizedText;
  /** Names of the known values, e.g. `{ ios: { label: "iPhone", icon: "apple" } }`. */
  readonly values?: Readonly<Record<string, LocalizedText | Named>>;
  /** The notice of this value on the card, when it needs one: an app version that is too old. */
  readonly warn?: (value: string, facts: Facts) => Warning | null;
  /** Title of its part of the incident page. `false` leaves it out. Default: `Context`. */
  readonly section?: LocalizedText | false;
  /** Shown on the cards of the board. `"fallback"`: only when no other fact has a text there. */
  readonly card?: boolean | "fallback";
  /** A filter of the board. */
  readonly filter?: boolean;
  /**
   * It says nothing about who the person is, e.g. the app version. `eraseSubject` keeps it. With
   * `card` or `filter`, the catalog shows where the incidents of a cause come from.
   */
  readonly anonymous?: boolean;
}

/** What the variables know besides the incident. */
export interface VariableContext {
  /** Name of the step, in the language of the emails. */
  readonly step: string;
  /** Name of the person of support who writes. */
  readonly sender: string;
}

/** A variable of the messages: `{{key}}`. What support writes in the incident wins over `value`. */
export interface VariableDefinition {
  readonly label: LocalizedText;
  readonly value: (incident: IncidentRecord, context: VariableContext) => string | null | undefined;
  /**
   * What the message says when there is no value. An empty text drops the variable: "Hi {{name}},"
   * becomes "Hi,". Without it, the message cannot be sent to that person until someone completes it.
   */
  readonly fallback?: LocalizedText;
}

/** A datum an incident may need. */
export interface DatumDefinition {
  readonly label: LocalizedText;
  /** How a message asks for it: `What is your order number?` */
  readonly ask?: LocalizedText;
}

/** A place the buttons of the emails can open. */
export interface LinkDefinition {
  readonly label: LocalizedText;
  readonly url: string;
}

/**
 * What a person of support can do. An `agent` works on the cases. A `lead` also assigns them to
 * others, sees the load of the team, writes to groups and edits the catalog of causes.
 */
export const levels = ["agent", "lead"] as const;
export type Level = (typeof levels)[number];

export interface TeamMember {
  readonly id: string;
  readonly name: string;
  readonly email?: string | null;
  readonly level: Level;
}

export interface OverdueEmails {
  /** Address of the screens of support, for the links, e.g. `https://example.com/support`. */
  readonly url: string;
  /** Default: the `email` adapter of the config. */
  readonly email?: EmailAdapter;
}

/** A person found by a search. */
export interface PersonMatch {
  /** Passed to `load`. */
  readonly id: string;
  readonly name: string | null;
  /** Second line: an email, a role. */
  readonly detail?: string | null;
}

/** A line about the person, or about what is wrong, on the incident page. */
export interface PersonLine {
  readonly label: LocalizedText;
  readonly value: string;
  readonly note?: LocalizedText;
  /** Title of its part of the page. Default: `Person`. */
  readonly section?: LocalizedText;
}

/** How support finds people of the app. */
export interface People {
  readonly search: (term: string, qb: Quickben) => Promise<readonly PersonMatch[]>;
  /**
   * The subject to open an incident of `process` by hand. Return the key its detector uses, so
   * the person never has two.
   */
  readonly load: (id: string, process: string, qb: Quickben) => Promise<SubjectWithFacts | null>;
  /** More about the person of an incident, and the link to their page, if `viewer` can open it. */
  readonly describe?: (
    subject: Subject,
    qb: Quickben,
    viewer: QuickbenUser,
  ) => Promise<{ readonly href?: string; readonly lines?: readonly PersonLine[] } | null>;
}

/** A change made by a person, for the app's audit log. */
export interface SupportChange {
  /** The operation, e.g. `support.incident.resolve`. */
  readonly operation: string;
  /** Id of the incident or the cause, when there is one. */
  readonly target: string | null;
  readonly user: QuickbenUser;
  readonly req: Request | undefined;
}

/**
 * The mailbox of the incidents. Each one gets its own reply address, `case-<code>@<domain>`,
 * and the provider posts what arrives there to `POST /support/inbound`.
 */
export interface Inbox {
  /** Only for this: every email that arrives there comes to support, e.g. `reply.example.com`. */
  readonly domain: string;
  /** Name of the reply address. Default: the name of the brand. */
  readonly name?: string;
  /** Checks who sends the request and reads it, e.g. `sendgridInbound({ publicKey })`. */
  readonly read: (req: Request) => Promise<InboundEmail>;
  /** The mailbox of the team, for the emails of no incident. */
  readonly forwardTo: string;
  /** Sends them there. Default: the `email` adapter of the config. */
  readonly email?: EmailAdapter;
  /**
   * The same as the option `files`, for an app that only receives emails.
   */
  readonly files?: (qb: Quickben) => FileLibrary;
}

/** Options of `support()`. */
export interface SupportOptions {
  /** What support watches. Each one has a board. */
  readonly processes: readonly SupportProcess[];
  /** Name, logo and color of the emails. */
  readonly brand: EmailBrand;
  /** Who finds the problems, inside a sentence. Default `the system`. */
  readonly detector?: LocalizedText;
  /** Who works in support, by the id of their user. It is read in each request. */
  readonly team: (qb: Quickben) => Promise<readonly TeamMember[]>;
  /** When a deadline passes, `runSupport` tells the leads, and the agent who has the incident. */
  readonly overdueEmails?: OverdueEmails;
  readonly people?: People;
  /** Data an incident may need, by key: `{ phone: { en: "Phone", es: "Teléfono" } }`. */
  readonly data?: Readonly<Record<string, LocalizedText | DatumDefinition>>;
  /** Context of the cases, by key. Detectors can only store these. */
  readonly facts?: Readonly<Record<string, FactDefinition>>;
  /**
   * Where cases come from, by the `origin` of the subjects. One with the id of a channel says that
   * the person wrote there: the reply opens in it.
   */
  readonly origins?: Readonly<Record<string, LocalizedText | Named>>;
  /** Default: `[emailChannel()]`. */
  readonly channels?: readonly Channel[];
  /** Variables of the messages. Default: {@link defaultVariables}. */
  readonly variables?: Readonly<Record<string, VariableDefinition>>;
  /** Places the editor offers for the buttons, besides any address. */
  readonly links?: readonly LinkDefinition[];
  /** When support works. Without it, deadlines run day and night. */
  readonly workingHours?: WorkingHours;
  /** Deadlines of a severity, for the incidents whose cause has another one. */
  readonly terms?: Partial<Readonly<Record<Severity, Terms>>>;
  /** The email that tells a person their incident is solved. Without it, nobody is told. */
  readonly closing?: Pick<ReplySeed, "subject" | "text">;
  /**
   * Link to the record of an incident or of a datum, if `viewer` can open it. With `null`, the
   * record is hidden and the datum has no link. Without this, the id of the record shows.
   */
  readonly relatedLink?: (
    related: Related,
    qb: Quickben,
    viewer: QuickbenUser,
  ) => { readonly href: string; readonly label: LocalizedText } | null;
  /**
   * Images in emails, kept by `@quickben/plugin-files` with the rule `support-image`. `files` is
   * its `getFiles`. `publicUrl` is the address of the API as people reach it, e.g.
   * `https://example.com/api`. Without it, images are inserted by address only.
   */
  readonly images?: {
    readonly publicUrl: string;
    readonly files: (qb: Quickben) => FileLibrary;
  };
  /** Receive the answers to the emails, each one in its incident. */
  readonly inbox?: Inbox;
  /**
   * Keeps the images, sound, video and PDF files that people send, with the rule
   * `support-attachment`. It is the `getFiles` of `@quickben/plugin-files`. Without it, only their
   * names are kept.
   */
  readonly files?: (qb: Quickben) => FileLibrary;
  /**
   * Know when a person opens an email: each one leaves with a pixel of its own. `publicUrl` is
   * the address of the API as people reach it, e.g. `https://example.com/api`. Say it in your
   * privacy policy.
   */
  readonly openTracking?: { readonly publicUrl: string };
  /** Called after each change a person makes through the endpoints. An error is logged. */
  readonly onChange?: (change: SupportChange, qb: Quickben) => void | Promise<void>;
}

export interface SupportState {
  readonly processes: ReadonlyMap<string, SupportProcess>;
  readonly channels: ReadonlyMap<string, Channel>;
  readonly brand: EmailBrand;
  readonly team: SupportOptions["team"];
  readonly overdueEmails: OverdueEmails | undefined;
  readonly people: People | undefined;
  readonly detector: LocalizedText;
  readonly data: Readonly<Record<string, DatumDefinition>>;
  readonly facts: Readonly<Record<string, FactDefinition>>;
  readonly origins: Readonly<Record<string, LocalizedText | Named>>;
  readonly variables: Readonly<Record<string, VariableDefinition>>;
  readonly links: readonly LinkDefinition[];
  readonly workingHours: WorkingHours | undefined;
  readonly terms: Readonly<Record<Severity, Terms>>;
  readonly closing: SupportOptions["closing"];
  readonly relatedLink: SupportOptions["relatedLink"];
  readonly images: SupportOptions["images"];
  readonly inbox: Inbox | undefined;
  readonly files: SupportOptions["files"];
  readonly openTracking: SupportOptions["openTracking"];
  readonly onChange: SupportOptions["onChange"];
}

/** The first name, or nothing when it is not a real one: only the start of the email, or digits. */
export function firstName({ name, email }: Pick<IncidentRecord, "name" | "email">): string {
  const whole = name?.trim() ?? "";
  const first = whole.split(/\s+/)[0] ?? "";
  if (/\d/.test(first) || whole.toLowerCase() === email?.split("@")[0]?.toLowerCase()) return "";
  const isShouted = first.length > 1 && first === first.toUpperCase();
  return isShouted ? first.charAt(0) + first.slice(1).toLowerCase() : first;
}

/**
 * `name`, the first name of the person; `step`, where they are in the process; and `sender`,
 * who writes.
 */
export const defaultVariables = {
  name: { label: { en: "First name", es: "Nombre" }, value: firstName, fallback: "" },
  step: { label: { en: "Step", es: "Paso" }, value: (_incident, { step }) => step },
  sender: {
    label: { en: "Who writes", es: "Quien escribe" },
    value: (_incident, { sender }) => sender,
  },
} as const satisfies Record<string, VariableDefinition>;

/** Whether a variable is `sender`, or {@link defaultVariables}`.sender` with another key. */
export const isSender = (key: string, { value }: VariableDefinition): boolean =>
  key === "sender" || value === defaultVariables.sender.value;

const HOUR = 60;
const defaultTerms = {
  low: { firstResponseMinutes: 8 * HOUR, solutionMinutes: 48 * HOUR },
  normal: { firstResponseMinutes: 4 * HOUR, solutionMinutes: 24 * HOUR },
  high: { firstResponseMinutes: HOUR, solutionMinutes: 8 * HOUR },
} as const satisfies Record<Severity, Terms>;

export const isDefined = <T extends { readonly label: LocalizedText }>(
  value: LocalizedText | T,
): value is T => typeof value === "object" && "label" in value;

function byId<T extends { readonly id: string }>(items: readonly T[], what: string) {
  const map = new Map(items.map((item) => [item.id, item]));
  if (map.size !== items.length) throw new ConfigError(`support: two ${what} have the same id`);
  return map;
}

/** Mail that it forwards to its own domain would come back. */
const isReachable = ({ domain, forwardTo }: Inbox): boolean =>
  cleanEmail(`case@${domain}`) !== null &&
  cleanEmail(forwardTo)?.endsWith(`@${domain.toLowerCase()}`) === false;

export function resolveOptions(options: SupportOptions): SupportState {
  const data = Object.fromEntries(
    Object.entries(options.data ?? {}).map(([key, datum]) => [
      key,
      isDefined(datum) ? datum : { label: datum },
    ]),
  );
  if (options.workingHours && !areValid(options.workingHours)) {
    throw new ConfigError("support: workingHours needs days from 1 to 7 and `from` before `to`");
  }
  const { inbox } = options;
  if (inbox && !isReachable(inbox)) {
    throw new ConfigError("support: inbox needs a domain, and `forwardTo` outside that domain");
  }
  const codes = new Set<string>();
  for (const { id, causes = [] } of options.processes) {
    for (const { code, requiredData = [] } of causes) {
      if (codes.has(code)) throw new ConfigError(`support: two causes have the code "${code}"`);
      codes.add(code);
      const unknown = requiredData.find((key) => !Object.hasOwn(data, key));
      if (unknown !== undefined) {
        throw new ConfigError(`support: "${code}" of "${id}" needs "${unknown}", missing in data`);
      }
    }
  }
  return {
    processes: byId(options.processes, "processes"),
    channels: byId(options.channels ?? [emailChannel()], "channels"),
    brand: options.brand,
    team: options.team,
    overdueEmails: options.overdueEmails,
    people: options.people,
    detector: options.detector ?? { en: "the system", es: "el sistema" },
    data,
    facts: options.facts ?? {},
    origins: options.origins ?? {},
    variables: options.variables ?? defaultVariables,
    links: options.links ?? [],
    workingHours: options.workingHours,
    terms: { ...defaultTerms, ...options.terms },
    closing: options.closing,
    relatedLink: options.relatedLink,
    images: options.images,
    inbox,
    files: options.files ?? inbox?.files,
    openTracking: options.openTracking,
    onChange: options.onChange,
  };
}

const states = pluginState<SupportState>("@quickben/plugin-support");

export function registerState(config: QuickbenConfig, state: SupportState): void {
  states.set(config, state);
}

export function stateOf(qb: Quickben): SupportState {
  const state = states.get(qb.config);
  if (!state) throw new ConfigError("support: add support({ … }) to `plugins`");
  return state;
}

/** The user as a person of support. Throws `ForbiddenError` when they are not one. */
export async function memberOf(qb: Quickben, user: QuickbenUser): Promise<TeamMember> {
  const member = (await stateOf(qb).team(qb)).find(({ id }) => id === user.id);
  if (!member) throw new ForbiddenError("Only for the people of support");
  return { ...member, email: user.email ?? member.email ?? null };
}

export function timeZoneOf(qb: Quickben): string {
  const { timeZone } = qb.config.admin;
  return isTimeZone(timeZone) ? (timeZone ?? "UTC") : "UTC";
}

export function clockOf(qb: Quickben): Clock {
  const { workingHours } = stateOf(qb);
  const timeZone = timeZoneOf(qb);
  return {
    day: minutes(workdayMinutes(workingHours)),
    after: (now, ms) => dueAfter(now, ms, workingHours, timeZone),
  };
}

export function cleanFacts(state: SupportState, facts: Facts | undefined): Facts {
  return Object.fromEntries(
    Object.keys(state.facts).flatMap((key) => {
      const value = facts?.[key];
      return value ? [[key, value]] : [];
    }),
  );
}
