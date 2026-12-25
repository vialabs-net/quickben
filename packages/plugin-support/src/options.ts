import { ConfigError, isTimeZone, pluginState } from "@quickben/core";

import { emailChannel } from "./channel";
import { minutes } from "./time";

import type { Channel } from "./channel";
import type { EmailBrand } from "./email";
import type { Facts, Related, Subject, SubjectWithFacts, SupportProcess } from "./process";
import type { IncidentRecord } from "./records";
import type { LocalizedText, Quickben, QuickbenConfig, QuickbenUser } from "@quickben/core";

/** A fact of the context of a case: where it comes from. */
export interface FactDefinition {
  readonly label: LocalizedText;
  /** Text of the known values, e.g. `{ ios: "iPhone" }`. Other values show as they are. */
  readonly values?: Readonly<Record<string, LocalizedText>>;
  /** Shown on the cards of the board. */
  readonly card?: boolean;
  /** A filter of the board. */
  readonly filter?: boolean;
  /**
   * It says nothing about who the person is, e.g. the app version. `eraseSubject` keeps it, and
   * the catalog shows where most incidents of a cause come from.
   */
  readonly anonymous?: boolean;
}

/** A variable of the messages: `{{key}}`. */
export interface VariableDefinition {
  readonly label: LocalizedText;
  /** Empty when there is nothing to say: the message drops the variable. */
  readonly value: (incident: IncidentRecord, step: string) => string | null | undefined;
}

export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly email?: string | null;
}

/** A person found by a search. */
export interface PersonMatch {
  /** Passed to `load`. */
  readonly id: string;
  readonly name: string | null;
  /** Second line: an email, a role. */
  readonly detail?: string | null;
}

/** A line about the person on the incident page. */
export interface PersonLine {
  readonly label: LocalizedText;
  readonly value: string;
  readonly note?: LocalizedText;
}

/** How support finds people of the app. */
export interface People {
  readonly search: (term: string, qb: Quickben) => Promise<readonly PersonMatch[]>;
  /**
   * The subject to open an incident of `process` by hand. Return the key its detector uses, so
   * the person never has two.
   */
  readonly load: (id: string, process: string, qb: Quickben) => Promise<SubjectWithFacts | null>;
  /** More about the person of an incident, and the link to their page in the app. */
  readonly describe?: (
    subject: Subject,
    qb: Quickben,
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

/** Options of `support()`. */
export interface SupportOptions {
  /** What support watches. Each one has a board. */
  readonly processes: readonly SupportProcess[];
  /** Name, logo and color of the emails. */
  readonly brand: EmailBrand;
  /** Who can take an incident. */
  readonly staff: (qb: Quickben) => Promise<readonly StaffMember[]>;
  readonly people?: People;
  /** Data an incident may need, by key: `{ phone: { en: "Phone", es: "Teléfono" } }`. */
  readonly data?: Readonly<Record<string, LocalizedText>>;
  /** Context of the cases, by key. Detectors can only store these. */
  readonly facts?: Readonly<Record<string, FactDefinition>>;
  /** Where cases come from, by the `origin` of the subjects. */
  readonly origins?: Readonly<Record<string, LocalizedText>>;
  /** Default: `[emailChannel()]`. */
  readonly channels?: readonly Channel[];
  /** Variables of the messages. Default: {@link defaultVariables}. */
  readonly variables?: Readonly<Record<string, VariableDefinition>>;
  /**
   * Actions of the app in the permissions, besides writing, asking for data, handing off and
   * closing. `personOnly`: no permission can hand it to an automated agent.
   */
  readonly actions?: Readonly<
    Record<string, { readonly label: LocalizedText; readonly personOnly?: boolean }>
  >;
  /** Link to the record of an incident. */
  readonly relatedLink?: (
    related: Related,
    qb: Quickben,
  ) => { readonly href: string; readonly label: LocalizedText } | null;
  /** Who works in support. Default: users with the role `platform-admin`. */
  readonly canUse?: (user: QuickbenUser) => boolean;
  /** Who changes what an automated agent may do. Default: same as `canUse`. */
  readonly canManage?: (user: QuickbenUser) => boolean;
  /** Name of a user in the history. Default: from `staff`, else the email. */
  readonly nameOf?: (user: QuickbenUser) => string | undefined;
  /**
   * Images in emails, kept in the `storage` of the config. `publicUrl` is the address of the
   * API as people reach it, e.g. `https://example.com/api`. Without it, images are inserted by
   * address only.
   */
  readonly images?: { readonly publicUrl: string };
  /** Most people one message can go to. Default 200. */
  readonly groupLimit?: number;
  /** Minutes after writing to a person to look at the case again. Default 24 hours. */
  readonly reviewMinutes?: number;
  /** Called after each change a person makes through the endpoints. */
  readonly onChange?: (change: SupportChange, qb: Quickben) => void | Promise<void>;
}

/** Options after defaults. */
export interface SupportState {
  readonly processes: ReadonlyMap<string, SupportProcess>;
  readonly channels: ReadonlyMap<string, Channel>;
  readonly brand: EmailBrand;
  readonly staff: SupportOptions["staff"];
  readonly people: People | undefined;
  readonly data: Readonly<Record<string, LocalizedText>>;
  readonly facts: Readonly<Record<string, FactDefinition>>;
  readonly origins: Readonly<Record<string, LocalizedText>>;
  readonly variables: Readonly<Record<string, VariableDefinition>>;
  readonly actions: Readonly<
    Record<string, { readonly label: LocalizedText; readonly personOnly: boolean }>
  >;
  readonly relatedLink: SupportOptions["relatedLink"];
  readonly canUse: (user: QuickbenUser) => boolean;
  readonly canManage: (user: QuickbenUser) => boolean;
  readonly nameOf: SupportOptions["nameOf"];
  readonly images: SupportOptions["images"];
  readonly groupLimit: number;
  readonly reviewMs: number;
  readonly onChange: SupportOptions["onChange"];
}

/** The first name, or nothing when it is not a real one: the start of the email, or has digits. */
export function firstName({ name, email }: Pick<IncidentRecord, "name" | "email">): string {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  if (/\d/.test(first) || first.toLowerCase() === email?.split("@")[0]?.toLowerCase()) return "";
  const isShouted = first.length > 1 && first === first.toUpperCase();
  return isShouted ? first.charAt(0) + first.slice(1).toLowerCase() : first;
}

/** `name`, the first name of the person, and `step`, where they are in the process. */
export const defaultVariables = {
  name: { label: { en: "First name", es: "Nombre" }, value: firstName },
  step: { label: { en: "Step", es: "Paso" }, value: (_incident, step) => step },
} as const satisfies Record<string, VariableDefinition>;

const isPlatformAdmin = (user: QuickbenUser) => user.roles?.includes("platform-admin") === true;

const builtInActions = {
  request_data: { label: { en: "Ask for a datum", es: "Pedir un dato" }, personOnly: false },
  handoff: { label: { en: "Hand off", es: "Derivar" }, personOnly: false },
  close: { label: { en: "Close the incident", es: "Cerrar la incidencia" }, personOnly: false },
} as const;

function byId<T extends { readonly id: string }>(items: readonly T[], what: string) {
  const map = new Map(items.map((item) => [item.id, item]));
  if (map.size !== items.length) throw new ConfigError(`support: two ${what} have the same id`);
  return map;
}

export function resolveOptions(options: SupportOptions): SupportState {
  const channels = byId(options.channels ?? [emailChannel()], "channels");
  const canUse = options.canUse ?? isPlatformAdmin;
  const data = options.data ?? {};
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
    channels,
    brand: options.brand,
    staff: options.staff,
    people: options.people,
    data,
    facts: options.facts ?? {},
    origins: options.origins ?? {},
    variables: options.variables ?? defaultVariables,
    actions: {
      ...Object.fromEntries(
        [...channels.values()].map(({ id, label }) => [id, { label, personOnly: false }]),
      ),
      ...builtInActions,
      ...Object.fromEntries(
        Object.entries(options.actions ?? {}).map(([key, { label, personOnly = false }]) => [
          key,
          { label, personOnly },
        ]),
      ),
    },
    relatedLink: options.relatedLink,
    canUse,
    canManage: options.canManage ?? canUse,
    nameOf: options.nameOf,
    images: options.images,
    groupLimit: options.groupLimit ?? 200,
    reviewMs: minutes(options.reviewMinutes ?? 24 * 60),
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

export function timeZoneOf(qb: Quickben): string {
  const { timeZone } = qb.config.admin;
  return isTimeZone(timeZone) ? (timeZone ?? "UTC") : "UTC";
}

/** The declared facts that have a value. */
export function cleanFacts(state: SupportState, facts: Facts | undefined): Facts {
  return Object.fromEntries(
    Object.keys(state.facts).flatMap((key) => {
      const value = facts?.[key];
      return value ? [[key, value]] : [];
    }),
  );
}
