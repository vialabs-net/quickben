/** Stored shapes of the plugin's collections, as the plugin reads them. */
import type { MessageDocument } from "./document";
import type { Facts, Related, Resolver, Severity } from "./process";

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

/** Who did something: a person of support, the detector, an automated agent, or the customer. */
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
}

export const deadlineKinds = ["firstResponse", "solution", "review"] as const;
export type DeadlineKind = (typeof deadlineKinds)[number];

export interface Deadline {
  readonly dueAt: string;
  readonly metAt?: string;
  readonly missedAt?: string;
}
export type Deadlines = Readonly<Partial<Record<DeadlineKind, Deadline>>>;

/** A datum of an incident. Without `value`, it was asked for and has not arrived. */
/** Data that the contact of the person already answers. */
export const isContact = (key: string): key is "email" | "phone" =>
  key === "email" || key === "phone";

export interface Datum {
  readonly value?: string;
  readonly source?: "staff" | "system";
  readonly note?: string;
  readonly providedAt?: string;
  readonly requestedAt?: string;
}
export type DatumMap = Readonly<Record<string, Datum>>;

/** Why an incident closed. `duplicate` names the incident that stays. */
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

/** A reply of the catalog, ready to use. */
export interface SavedReply {
  /** Unique in the catalog. */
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
  /** The cause in force. */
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
  /** The facts when the incident opened. */
  readonly openedFacts: Facts;
  readonly related: Related | null;
  readonly data: DatumMap;
  readonly deadlines: Deadlines;
  /** The next deadline that has not passed. */
  readonly dueAt: string | null;
  /** The last message did not arrive. */
  readonly undelivered: boolean;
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
  "handoff",
  "sending",
  "sent",
  "send_failed",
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

/** What an action sends. */
export interface ActionContent {
  /** With its variables, to write it again. `sentSubject` has their values. */
  readonly subject?: string;
  readonly body?: MessageDocument;
  readonly sentSubject?: string;
  readonly html?: string;
  readonly text?: string;
  /** Id of the saved reply it started from. */
  readonly reply?: string;
  readonly requests?: readonly string[];
  readonly redirectedTo?: string;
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

export const permissionModes = ["automatic", "approval", "person"] as const;
export type PermissionMode = (typeof permissionModes)[number];

export interface PermissionRecord extends System {
  readonly key: string;
  readonly process: string;
  readonly action: string;
  readonly mode: PermissionMode;
  readonly updatedBy: string | null;
}
