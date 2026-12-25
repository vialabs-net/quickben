/** The periodic run: transfers that stopped, pending deletes and retention rules. */
import pLimit from "p-limit";

import { DAY_MS, FILE_COPIES, SYSTEM } from "./options";
import { checkOriginals } from "./originals";
import { claim, copiesOf, errorText, later, locate } from "./registry";
import { deleteFile, removeCopy } from "./remove";
import { exists, field, step } from "./step";
import { resume, transfer } from "./transfer";

import type { FileRule } from "./options";
import type { CopyRow, FilesContext } from "./registry";
import type { FilesFailure, Run, RunReport } from "./step";

/** Options of `run`. */
export interface RunOptions {
  /** Most files each step takes. Default 500. */
  limit?: number;
  /** Files worked on at the same time. The limit of each store also applies. Default 4. */
  concurrency?: number;
  /** Count the due work and change nothing. */
  dryRun?: boolean;
}

async function applyRule(current: Run, kind: string, rule: FileRule): Promise<void> {
  const { context } = current;
  if (rule.keepDays === undefined) return;
  const before = later(context.options, -rule.keepDays * DAY_MS);
  const old = [field("kind", "eq", kind), field("createdAt", "lte", before)];
  if (rule.disposable) {
    const extra = [...old, field("state", "eq", "ready"), field("original", "eq", false)];
    await step(current, "dropped", "keep", extra, (row) => dropCopy(context, row));
  } else {
    await step(current, "expired", "keep", old, async (row) => {
      await deleteFile(context, row.id);
      return true;
    });
  }
}

/** See `FileLibrary.run`. */
export async function run(context: FilesContext, options: RunOptions = {}): Promise<RunReport> {
  const { limit = 500, concurrency = 4, dryRun = false } = options;
  const removed = { resumed: 0, deleted: 0, expired: 0, dropped: 0 };
  const originals = { checked: 0, missing: 0, gone: 0 };
  const report: RunReport = { ...removed, ...originals, failures: [], more: false };
  const current: Run = { context, report, pool: pLimit(concurrency), limit, dryRun };
  const due = field("dueAt", "lte", later(context.options, 0));
  const copying = [due, field("state", "eq", "copying")];
  await step(current, "resumed", "copy", copying, (row) => resume(context, row));
  const deleting = [due, field("state", "in", ["retired", "deleting"])];
  await step(current, "deleted", "delete", deleting, async (row) => {
    const outcome = await removeCopy(context, row);
    if (outcome === "failed") throw new Error("The store did not delete the object");
    return outcome === "removed";
  });
  for (const [kind, rule] of context.options.rules) await applyRule(current, kind, rule);
  await checkOriginals(current);
  return report;
}

/** Drop a copy only while its original can be found. */
async function dropCopy(context: FilesContext, row: CopyRow): Promise<boolean> {
  const copies = row.file ? await copiesOf(context.qb, row.file) : [];
  const original = copies.find((copy) => copy.original && copy.state === "ready");
  if (!original || !(await exists(context, original))) {
    throw new Error("The original was not found; the copy stays");
  }
  const dueAt = later(context.options, 0);
  const marked = await claim(context.qb, row, { state: "deleting", dueAt });
  return marked !== null && (await removeCopy(context, marked)) !== "skipped";
}

/** Options of `moveAll`. */
export interface MoveAllOptions extends Omit<RunOptions, "dryRun"> {
  from: string;
  to: string;
  kind?: string;
  /** `nextCursor` of the previous call. */
  cursor?: string;
}

/** What `moveAll` did. */
export interface MoveAllReport {
  moved: number;
  failures: FilesFailure[];
  /** Pass it to the next call. `null` after the last file. */
  nextCursor: string | null;
}

/** Move the originals of a store, one page per call. */
export async function moveAll(
  context: FilesContext,
  { from, to, kind, limit = 500, concurrency = 4, cursor }: MoveAllOptions,
): Promise<MoveAllReport> {
  const page = await context.qb.find(
    FILE_COPIES,
    {
      where: {
        store: { eq: from },
        original: { eq: true },
        state: { eq: "ready" },
        ...(kind === undefined ? {} : { kind: { eq: kind } }),
      },
      sort: "createdAt",
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    },
    SYSTEM,
  );
  const report: MoveAllReport = { moved: 0, failures: [], nextCursor: page.nextCursor };
  const pool = pLimit(concurrency);
  const move = async ({ file }: CopyRow) => {
    try {
      if (!file || !(await locate(context.qb, file)).file) return;
      await transfer(context, file, { to }, true);
      report.moved += 1;
    } catch (error) {
      report.failures.push({ operation: "move", file, store: from, message: errorText(error) });
    }
  };
  await Promise.all((page.docs as unknown as CopyRow[]).map((row) => pool(() => move(row))));
  return report;
}
