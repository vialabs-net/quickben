/** What the steps of a run share. */
import { FILE_COPIES, FILES, storeOf } from "./options";
import { errorText } from "./registry";

import type { CopyRow, FilesContext } from "./registry";
import type { WhereNode, WhereOperator } from "@quickben/core";
import type { LimitFunction } from "p-limit";

/** A failure of a run or of `moveAll`. The next run tries again. */
export interface FilesFailure {
  operation: "copy" | "move" | "delete" | "keep" | "check";
  file: string | null;
  store: string | null;
  message: string;
}

/** What `run` did, or would do with `dryRun`. */
export interface RunReport {
  /** Copies, moves and uploads that had stopped or failed. */
  resumed: number;
  /** Objects deleted: deleted files, and old copies of moves. */
  deleted: number;
  /** Files deleted because their `keepDays` passed. */
  expired: number;
  /** Disposable copies dropped because their `keepDays` passed. */
  dropped: number;
  /** Originals looked for in read-only stores. */
  checked: number;
  /** Originals marked as missing at the end of the run. */
  missing: number;
  /** Files deleted because their original was still missing after `graceDays`. */
  gone: number;
  failures: FilesFailure[];
  /** A step reached `limit` and did work: run again. */
  more: boolean;
}

type Step = "resumed" | "deleted" | "expired" | "dropped";

export const field = (name: string, op: WhereOperator, value: unknown): WhereNode => ({
  field: name,
  op,
  value,
});

export interface Run {
  readonly context: FilesContext;
  readonly report: RunReport;
  readonly pool: LimitFunction;
  readonly limit: number;
  readonly dryRun: boolean;
}

export const OLDEST_FIRST = [
  { field: "createdAt", direction: "asc" },
  { field: "id", direction: "asc" },
] as const;

export function addFailure(
  { report }: Run,
  operation: FilesFailure["operation"],
  { file, store }: { file: string | null; store: string | null },
  error: unknown,
): void {
  report.failures.push({ operation, file, store, message: errorText(error) });
}

/** Work on the rows of `where`, oldest first. `work` returns `false` for a row it did not change. */
export async function step(
  run: Run,
  name: Step,
  operation: FilesFailure["operation"],
  conditions: WhereNode[],
  work: (row: CopyRow) => Promise<boolean>,
): Promise<void> {
  const { context, report, pool, limit, dryRun } = run;
  const ofFiles = name === "expired";
  const collection = ofFiles ? FILES : FILE_COPIES;
  const where = { and: conditions };
  if (dryRun) {
    report[name] += await context.qb.db.count({ collection, where });
    return;
  }
  const rows = (await context.qb.db.find({
    collection,
    where,
    sort: OLDEST_FIRST,
    limit,
  })) as unknown as CopyRow[];
  const one = async (row: CopyRow): Promise<boolean> => {
    try {
      if (await work(row)) report[name] += 1;
      return true;
    } catch (error) {
      addFailure(run, operation, ofFiles ? { file: row.id, store: null } : row, error);
      return false;
    }
  };
  const done = await Promise.all(rows.map((row) => pool(() => one(row))));
  report.more ||= rows.length === limit && done.includes(true);
}

export const exists = async (
  { options }: FilesContext,
  { store, key }: CopyRow,
): Promise<boolean> => {
  const { limit, storage } = storeOf(options, store);
  return (await limit(() => storage.head(key))) !== null;
};
