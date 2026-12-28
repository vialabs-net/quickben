import { ConfigError } from "@quickben/core";

import type { LocalizedText, Quickben } from "@quickben/core";
import type { Block } from "@quickben/plugin-templates/email";

/** Values that say where a case comes from, by the keys of the `facts` option. */
export type Facts = Readonly<Record<string, string | null | undefined>>;

/** Who or what an incident is about. */
export interface Subject {
  /**
   * Unique in the app, e.g. `user:42` or `job:nightly`. There is one open incident for each
   * process, cause and subject key.
   */
  readonly key: string;
  /** Id of the person, the same in every subject they appear in. */
  readonly person?: string | null;
  /** A key of the `origins` option. */
  readonly origin?: string | null;
  readonly name?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
}

/** A subject and where the case comes from. */
export interface SubjectWithFacts {
  readonly subject: Subject;
  readonly facts?: Facts;
}

/** The record an incident or a datum is about. `relatedLink` turns it into a link. */
export interface Related {
  readonly type: string;
  readonly id: string;
}

/** Something the person did before the incident opened. */
export interface PastStep {
  readonly at: Date;
  readonly text: string;
}

/** A datum the detector already knows, by the keys of the `data` option. */
export interface DetectedDatum {
  readonly value: string;
  /** Where it comes from, e.g. `from their account`. */
  readonly note?: string;
  readonly related?: Related;
}

/** The subject is stuck. */
export interface Problem {
  readonly kind: "problem";
  /** Code of a cause of the process. */
  readonly cause: string;
  /** The record or fact that proves it. Another one is another problem. Default `open`. */
  readonly evidence?: string;
  /** Default: the step of the cause. */
  readonly step?: string;
  /** One line for the card. */
  readonly summary: string;
  /** Why the incident opens, for the history. Default: the summary. */
  readonly reason?: string;
  readonly since?: Date | null;
  readonly related?: Related | null;
  readonly history?: readonly PastStep[];
  readonly data?: Readonly<Record<string, DetectedDatum | undefined>>;
}

/** What a detector says about one subject. */
export type Signal =
  | Problem
  /** Neither stuck nor finished. */
  | { readonly kind: "progress"; readonly step?: string }
  /** It ended well: the open incident closes. */
  | ({ readonly kind: "done"; readonly step?: string } & Pick<Problem, "summary" | "data">);

/** One observed subject. */
export interface Observation extends SubjectWithFacts {
  /** What is watched, unique in the process. Usually a prefix and an id: `payment:42`. */
  readonly track: string;
  readonly signal: Signal;
}

export interface DetectorInput {
  readonly now: Date;
  /** Tracks with an open incident. Observe them even when they are old, or they never close. */
  readonly open: readonly string[];
  readonly qb: Quickben;
}

/** Reads the app's data and says what it sees. It never writes. */
export type Detector = (input: DetectorInput) => Promise<readonly Observation[]>;

export interface ProcessStep {
  readonly id: string;
  readonly label: LocalizedText;
  /** What opens or closes an incident here, shown on the column of the board. */
  readonly rule?: LocalizedText;
  /** The end of the process: its column has the cases solved today. */
  readonly last?: boolean;
}

export type Severity = "low" | "normal" | "high";
/** Who solves a cause. */
export type Resolver = "support" | "development" | "provider";

/** A reply ready to use, shipped with a cause. */
export interface ReplySeed {
  readonly name: string;
  readonly subject: string;
  /**
   * Paragraphs, with `{{name}}` for a variable, and other blocks such as a button. In one string,
   * a blank line starts a paragraph.
   */
  readonly text: string | readonly (string | Block)[];
}

/** A cause shipped with the code. Added to the catalog once; staff can change it there. */
export interface CauseSeed {
  /** Stable and unique in the catalog, e.g. `PAY-REJECTED`. */
  readonly code: string;
  readonly step?: string;
  readonly title: string;
  readonly explanation?: string;
  /** Default `normal`. */
  readonly severity?: Severity;
  readonly firstResponseMinutes: number;
  readonly solutionMinutes: number;
  /** Keys of the `data` option the incident needs. */
  readonly requiredData?: readonly string[];
  /** Default `support`. */
  readonly resolver?: Resolver;
  readonly resolverName?: string;
  readonly replies?: readonly ReplySeed[];
  /** One step in each line. */
  readonly knownSolution?: string;
}

/** Something the app does that can get stuck, with its own board. */
export interface SupportProcess {
  /** Stable id: lowercase letters, digits and `-`. */
  readonly id: string;
  readonly label: LocalizedText;
  /** Columns of its board: the steps of the process, or the attention status (default). */
  readonly board?: "steps" | "status";
  /** In order. */
  readonly steps: readonly ProcessStep[];
  /** Start of the codes of its causes. Default: the first letters of the id. */
  readonly prefix?: string;
  readonly causes?: readonly CauseSeed[];
  /** Its cases are about the app, not about a person: support takes them and leaves notes. */
  readonly system?: boolean;
  readonly detect?: Detector | readonly Detector[];
  /** When the subject reached each step, by step id, for the incident page. */
  readonly progress?: (
    subject: Subject,
    qb: Quickben,
  ) => Promise<Readonly<Record<string, Date | null | undefined>>>;
}

const idPattern = /^[a-z][a-z\d-]{0,39}$/;

/**
 * Define a process: its steps, the causes it starts with and what detects a problem.
 *
 * ```ts
 * defineProcess({
 *   id: "orders",
 *   label: { en: "Orders", es: "Pedidos" },
 *   steps: [{ id: "shipping", label: { en: "Shipping", es: "Envío" } }],
 *   causes: [{ code: "ORD-LATE", step: "shipping", title: "The order is late",
 *     firstResponseMinutes: 240, solutionMinutes: 2880 }],
 *   detect: watch({ … }),
 * });
 * ```
 */
export function defineProcess(process: SupportProcess): SupportProcess {
  const fail = (message: string) => new ConfigError(`support: process "${process.id}": ${message}`);
  if (!idPattern.test(process.id)) throw fail("use lowercase letters, digits and - in the id");
  const steps = new Set(process.steps.map(({ id }) => id));
  if (steps.size !== process.steps.length) throw fail("two steps have the same id");
  const codes = new Set<string>();
  for (const { code, step } of process.causes ?? []) {
    if (codes.has(code)) throw fail(`two causes have the code "${code}"`);
    codes.add(code);
    if (step !== undefined && !steps.has(step)) throw fail(`"${code}" names the step "${step}"`);
  }
  return process;
}

export const prefixOf = ({ id, prefix }: SupportProcess): string =>
  prefix ?? id.replaceAll("-", "").slice(0, 3).toUpperCase();

/** The cause of what fits no other: one per process. */
export const unclassifiedCode = (process: SupportProcess): string =>
  `${prefixOf(process)}-UNCLASSIFIED`;

export const detectorsOf = ({ detect }: SupportProcess): readonly Detector[] => {
  if (detect === undefined) return [];
  return typeof detect === "function" ? [detect] : detect;
};
