/** Looks for the originals kept in read-only stores, and marks the missing ones. */
import { DAY_MS, FILE_COPIES, SYSTEM } from "./options";
import { copyAt, later } from "./registry";
import { deleteFile } from "./remove";
import { addFailure, exists, field, OLDEST_FIRST } from "./step";

import type { CopyRow } from "./registry";
import type { Run } from "./step";
import type { WhereNode } from "@quickben/core";

interface Answer {
  row: CopyRow;
  /** `null`: the store failed. */
  found: boolean | null;
}

async function look(run: Run, rows: readonly CopyRow[]): Promise<Answer[]> {
  const one = async (row: CopyRow): Promise<Answer> => {
    try {
      return { row, found: await exists(run.context, row) };
    } catch (error) {
      addFailure(run, "check", row, error);
      return { row, found: null };
    }
  };
  return Promise.all(rows.map((row) => run.pool(() => one(row))));
}

/**
 * An error when so many originals are missing that the store is the likely problem: a store
 * without access can answer that nothing exists. Marked originals say nothing about the store,
 * so originals seen recently complete the sample.
 */
async function suspicious(
  run: Run,
  originals: WhereNode[],
  answers: readonly Answer[],
): Promise<Error | null> {
  const { qb, options } = run.context;
  const { maxMissingShare: share, minMissing: cases } = options;
  const sample = answers.filter(({ row }) => row.missingSince === null);
  const wanted = 2 * cases - sample.length;
  if (wanted > 0) {
    const others = [
      field(
        "id",
        "notIn",
        answers.map(({ row }) => row.id),
      ),
      field("missingSince", "exists", false),
      field("verifiedAt", "exists", true),
    ];
    const rows = (await qb.db.find({
      collection: FILE_COPIES,
      where: { and: [...originals, ...others] },
      sort: [{ field: "verifiedAt", direction: "desc" }],
      limit: wanted,
    })) as unknown as CopyRow[];
    sample.push(...(await look(run, rows)));
  }
  const present = [...answers, ...sample].some(({ found }) => found);
  const answered = sample.filter(({ found }) => found !== null).length;
  const missing = sample.filter(({ found }) => found === false).length;
  if (present && (missing < cases || missing <= share * answered)) return null;
  return new Error(
    `${String(missing)} of ${String(answered)} originals were not found: none was marked or deleted`,
  );
}

/** Mark a missing original. Delete its file when it was marked `graceDays` ago. */
async function handleMissing({ context, report }: Run, row: CopyRow): Promise<void> {
  const { qb, options } = context;
  const now = options.now().getTime();
  const waited = row.missingSince !== null && now - Date.parse(row.missingSince) >= options.graceMs;
  if (waited && row.file && options.rules.get(row.kind ?? "")?.deleteMissing) {
    // A move may have made our copy the original since the row was read.
    const current = await copyAt(qb, row);
    if (!current?.original || current.missingSince === null) return;
    await deleteFile(context, row.file);
    report.gone += 1;
    return;
  }
  const missingSince = row.missingSince ?? later(options, 0);
  const dueAt = later(options, options.graceMs);
  await qb.update(FILE_COPIES, row.id, { missingSince, dueAt }, SYSTEM);
}

async function checkStore(run: Run, originals: WhereNode[], due: WhereNode): Promise<void> {
  const { context, report, limit } = run;
  const rows = (await context.qb.db.find({
    collection: FILE_COPIES,
    where: { and: [...originals, due] },
    sort: OLDEST_FIRST,
    limit,
  })) as unknown as CopyRow[];
  const answers = await look(run, rows);
  report.checked += rows.length;
  const absent = answers.filter(({ found }) => found === false);
  const problem = absent.length > 0 ? await suspicious(run, originals, answers) : null;
  const handled = answers.filter(({ found }) => found === true || (found === false && !problem));
  for (const { row, found } of handled) {
    try {
      const seen = { verifiedAt: later(context.options, 0), missingSince: null, dueAt: null };
      if (found) await context.qb.update(FILE_COPIES, row.id, seen, SYSTEM);
      else await handleMissing(run, row);
    } catch (error) {
      addFailure(run, "check", row, error);
    }
  }
  if (problem) addFailure(run, "check", { file: null, store: rows[0]?.store ?? null }, problem);
  report.more ||= rows.length === limit && handled.length > 0;
}

/** Check the originals that are due, store by store. */
export async function checkOriginals(run: Run): Promise<void> {
  const { context, report, dryRun } = run;
  const { qb, options } = context;
  const rules = [...options.rules].filter(([, rule]) => rule.checkOriginalDays !== undefined);
  if (rules.length === 0) return;
  const due = rules.map(([kind, { checkOriginalDays = 0 }]): WhereNode => {
    const before = later(options, -checkOriginalDays * DAY_MS);
    const old = [field("verifiedAt", "exists", false), field("verifiedAt", "lte", before)];
    return { and: [field("kind", "eq", kind), field("dueAt", "exists", false), { or: old }] };
  });
  // Missing originals have a date for their next check.
  const dueNow: WhereNode = { or: [...due, field("dueAt", "lte", later(options, 0))] };
  const kinds = rules.map(([kind]) => kind);
  for (const store of options.stores.values()) {
    if (!store.readOnly) continue;
    const originals = [
      field("store", "eq", store.name),
      field("kind", "in", kinds),
      field("state", "eq", "ready"),
      field("original", "eq", true),
    ];
    const count = (where: WhereNode) =>
      qb.db.count({ collection: FILE_COPIES, where: { and: [...originals, where] } });
    if (dryRun) report.checked += await count(dueNow);
    else await checkStore(run, originals, dueNow);
    report.missing += await count(field("missingSince", "exists", true));
  }
}
