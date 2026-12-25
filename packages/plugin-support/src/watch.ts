import { before, days } from "./time";

import type { Detector, Facts, Signal, SubjectWithFacts } from "./process";
import type { Quickben } from "@quickben/core";

export interface WatchContext {
  readonly now: Date;
  readonly qb: Quickben;
  /** The moment `ms` before now: `row.createdAt < before(minutes(30))`. */
  readonly before: (ms: number) => Date;
}

export interface WatchInput extends WatchContext {
  /** Start of the time window. */
  readonly since: Date;
  /** Owners with an open incident: read their rows too, whatever their age. */
  readonly open: string[];
}

/** Options of {@link watch}. */
export interface Watch<TRow> {
  /** Start of the tracks, unique in the process, e.g. `payment`. */
  readonly key: string;
  /** How far back `load` looks, in milliseconds. Default 30 days. */
  readonly window?: number;
  /** The rows of the time window and those of the open owners. */
  readonly load: (input: WatchInput) => Promise<readonly TRow[]>;
  /** Whose row it is. Rows of nobody are skipped. */
  readonly owner: (row: TRow) => string | null | undefined;
  /** When the row happened. The newest row of each owner counts. Default: the order of `load`. */
  readonly at?: (row: TRow) => Date;
  /** Choose the row that counts instead, from newest to oldest. Default: the newest. */
  readonly pick?: (rows: readonly TRow[], context: WatchContext) => TRow | undefined;
  /** What the row says about its owner. */
  readonly signal: (
    row: TRow,
    context: WatchContext & { readonly rows: readonly TRow[] },
  ) => Signal;
  /** The subjects of these owners, read together. Owners it leaves out are skipped. */
  readonly who: (
    owners: string[],
    rows: ReadonlyMap<string, TRow>,
    context: WatchContext,
  ) => Promise<ReadonlyMap<string, SubjectWithFacts>> | ReadonlyMap<string, SubjectWithFacts>;
  /** Facts of the row, on top of those of the subject. */
  readonly facts?: (row: TRow) => Facts;
}

function groupByOwner<TRow>(rows: readonly TRow[], { owner, at }: Watch<TRow>) {
  const groups = new Map<string, TRow[]>();
  for (const row of rows) {
    const id = owner(row);
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  if (at) for (const group of groups.values()) group.sort((a, b) => +at(b) - +at(a));
  return groups;
}

/**
 * A detector over rows of the app: load them, group them by owner, and say what the one that
 * counts means. The time window, the open incidents and the subjects are taken care of.
 *
 * ```ts
 * watch<Payment>({
 *   key: "payment",
 *   load: ({ since, open }) => db.payments({ since, orUsers: open }),
 *   owner: (row) => row.userId,
 *   at: (row) => row.createdAt,
 *   who: (ids) => loadUsers(ids),
 *   signal: (row, { before }) =>
 *     row.status === "failed" || row.createdAt < before(minutes(30))
 *       ? { kind: "problem", cause: "PAY-REJECTED", evidence: row.id, summary: "Rejected" }
 *       : { kind: "progress" },
 * });
 * ```
 */
export function watch<TRow>(definition: Watch<TRow>): Detector {
  const { key, window = days(30), load, pick, signal, who, facts } = definition;
  const prefix = `${key}:`;
  return async ({ now, open, qb }) => {
    const context: WatchContext = { now, qb, before: (ms) => before(now, ms) };
    const owners = open.flatMap((track) =>
      track.startsWith(prefix) ? [track.slice(prefix.length)] : [],
    );
    const loaded = await load({ ...context, since: before(now, window), open: owners });
    const groups = groupByOwner(loaded, definition);
    const chosen = new Map<string, TRow>();
    for (const [id, rows] of groups) {
      const row = pick ? pick(rows, context) : rows[0];
      if (row !== undefined) chosen.set(id, row);
    }
    const subjects = await who([...chosen.keys()], chosen, context);
    return [...chosen].flatMap(([id, row]) => {
      const found = subjects.get(id);
      if (!found) return [];
      return [
        {
          track: `${prefix}${id}`,
          subject: found.subject,
          facts: { ...found.facts, ...facts?.(row) },
          signal: signal(row, { ...context, rows: groups.get(id) ?? [] }),
        },
      ];
    });
  };
}
