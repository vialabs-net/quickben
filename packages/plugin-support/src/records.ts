import type { Level } from "./options";
import type { Facts, Related, Resolver, Severity } from "./process";
import type { MessageDocument } from "@quickben/plugin-templates/email";

interface System {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export const statuses = ["new", "in_progress", "waiting", "resolved"] as const;
export type Status = (typeof statuses)[number];
export type OpenStatus = Exclude<Status, "resolved">;

export const severities = ["low", "normal", "high"] as const satisfies readonly Severity[];
export const resolvers = [
  "support",
  "development",
  "provider",
] as const satisfies readonly Resolver[];

export const actorKinds = ["staff", "system", "agent", "customer"] as const;
export type ActorKind = (typeof actorKinds)[number];

export interface Actor {
  readonly kind: ActorKind;
  readonly id?: string | null;
  readonly name?: string | null;
}

export interface StaffActor extends Actor {
  readonly kind: "staff";
  readonly id: string;
  readonly name: string;
  readonly level: Level;
}

/** `response`: the person wrote back. */
export const deadlineKinds = ["firstResponse", "response", "review", "solution"] as const;
export type DeadlineKind = (typeof deadlineKinds)[number];

export interface Deadline {
  readonly dueAt: string;
  /** When the person wrote, in `response`. */
  readonly startedAt?: string;
  readonly metAt?: string;
  readonly missedAt?: string;
  /** Who still has to know that it passed, by id, and since when an email to them is leaving. */
  readonly tell?: Readonly<Record<string, string | null>>;
}
export type Deadlines = Readonly<Partial<Record<DeadlineKind, Deadline>>>;

/** Data that the contact of the person already answers. */
export const isContact = (key: string): key is "email" | "phone" =>
  key === "email" || key === "phone";

/** A datum of an incident. Without `value`, it was asked for and has not arrived. */
export interface Datum {
  readonly value?: string;
  readonly source?: "staff" | "system";
  readonly note?: string;
  readonly related?: Related;
  readonly providedAt?: string;
  readonly requestedAt?: string;
}
export type DatumMap = Readonly<Record<string, Datum>>;

export interface Resolution {
  readonly type: "staff" | "done" | "duplicate" | "erased";
  readonly text?: string;
  readonly number?: number;
}

/** Contact that support corrected. It wins over the one of the app. */
export interface Contact {
  readonly email?: string;
  readonly phone?: string;
}

export interface SavedReply {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly body: MessageDocument;
}

export interface IncidentRecord extends System {
  /** Short number for people, unique. */
  readonly number: number;
  readonly process: string;
  readonly step: string | null;
  readonly stepSince: string | null;
  readonly status: Status;
  readonly severity: Severity;
  /** 1: support. 2: handed off to development or a provider. */
  readonly level: number;
  readonly resolver: Resolver;
  readonly resolverName: string | null;
  readonly summary: string | null;
  readonly cause: string;
  readonly detectedCause: string | null;
  readonly confirmedCause: string | null;
  readonly subject: string;
  readonly person: string | null;
  readonly origin: string | null;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly contact: Contact | null;
  readonly facts: Facts;
  readonly openedFacts: Facts;
  readonly related: Related | null;
  readonly data: DatumMap;
  readonly deadlines: Deadlines;
  readonly dueAt: string | null;
  readonly undelivered: string | null;
  /** Its part of the reply address. Never changes. */
  readonly replyCode: string | null;
  /** Ids of the saved replies sent to the person. */
  readonly usedReplies: readonly string[];
  readonly assignee: string | null;
  readonly assigneeName: string | null;
  readonly openKey: string | null;
  readonly detectionKey: string | null;
  readonly signalKey: string | null;
  readonly openedAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: ActorKind | null;
  readonly resolution: Resolution | null;
  readonly reopened: number;
  readonly revision: number;
}

export interface CauseRecord extends System {
  readonly code: string;
  readonly process: string;
  readonly step: string | null;
  readonly title: string;
  readonly explanation: string | null;
  readonly severity: Severity;
  readonly firstResponseMinutes: number;
  readonly solutionMinutes: number;
  readonly requiredData: readonly string[];
  readonly resolver: Resolver;
  readonly resolverName: string | null;
  readonly replies: readonly SavedReply[];
  readonly knownSolution: string | null;
  readonly unclassified: boolean;
  readonly mergedInto: string | null;
}

export const eventTypes = [
  "opened",
  "reopened",
  "resolved",
  "detected",
  "step",
  "past",
  "status",
  "assigned",
  "severity",
  "cause",
  "note",
  "datum",
  "contact",
  "review",
  "handoff",
  "sending",
  "sent",
  "send_failed",
  "received",
  "deadline_missed",
  "erased",
] as const;
export type EventType = (typeof eventTypes)[number];

export interface EventRecord extends System {
  readonly key: string;
  readonly incident: string;
  readonly type: EventType;
  readonly actor: ActorKind;
  readonly actorId: string | null;
  readonly actorName: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly body: string | null;
  readonly at: string;
  readonly source: string | null;
}

/** `data.opened` of a `sent` event, when the email has the pixel. Empty: nobody opened it yet. */
export interface Opened {
  readonly at?: string;
  /** Their mail app loads the images of every email, so there is no way to know. */
  readonly hidden?: boolean;
}

/** A file the person sent. Without `file`, only its name was kept. */
export interface ReceivedFile {
  readonly name: string;
  readonly size: number;
  /** Id in the file library. */
  readonly file?: string;
}

/** `data` of a `received` event. */
export interface ReceivedData {
  readonly channel: string;
  /** Empty in a chat. */
  readonly subject: string;
  /** The phone to answer to, in a chat. */
  readonly address?: string;
  /** What the person did not write now: the earlier messages and the signature. */
  readonly quoted?: string;
  /** Part of the text is missing. */
  readonly cut?: boolean;
  /** The address or the phone it came from, when it is not the one of the incident. */
  readonly from?: string;
  /** Neither SPF nor DKIM confirms the sender. */
  readonly unconfirmed?: boolean;
  readonly automatic?: boolean;
  readonly files: readonly ReceivedFile[];
  /** How many files it had after those. */
  readonly moreFiles?: number;
}

export const actionStates = [
  "draft",
  "proposed",
  "approved",
  "sending",
  "sent",
  "failed",
  "rejected",
  "expired",
] as const;
export type ActionState = (typeof actionStates)[number];

export interface ActionContent {
  /** With its variables, to write it again. `sentSubject` has their values. */
  readonly subject?: string;
  readonly body?: MessageDocument;
  readonly sentSubject?: string;
  readonly html?: string;
  readonly text?: string;
  /** Id of the saved reply it started from. */
  readonly reply?: string | null;
  readonly requests?: readonly string[];
  readonly redirectedTo?: string;
  /** The provider refused the address. */
  readonly bounced?: boolean;
  /** Nobody knows whether it left. */
  readonly unknown?: boolean;
  /** Hash of the request, to refuse its key with another message. */
  readonly request?: string;
}

export interface ActionRecord extends System {
  readonly key: string;
  readonly incident: string;
  readonly type: string;
  readonly state: ActionState;
  readonly batch: string | null;
  readonly author: ActorKind;
  readonly authorId: string | null;
  readonly authorName: string | null;
  readonly approvedBy: string | null;
  readonly recipient: string | null;
  readonly content: ActionContent;
  readonly providerId: string | null;
  readonly error: string | null;
  readonly expiresAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}
