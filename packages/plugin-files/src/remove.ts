/** Deletes. The registry changes first; an object whose delete fails stays as a `deleting` row. */
import { NotFoundError } from "@quickben/core";

import { FILE_COPIES, FILES, storeOf, SYSTEM } from "./options";
import {
  claimAttempt,
  copiesOf,
  copyAt,
  findFile,
  inProgress,
  insertCopy,
  isLost,
  later,
  postpone,
  swap,
} from "./registry";

import type { CopyRow, FileLocation, FilesContext } from "./registry";

/** What happened with one object. `skipped`: another run has it. */
export type RemoveOutcome = "removed" | "failed" | "skipped";

/** Delete the object of a due row, then the row. */
export async function removeCopy(context: FilesContext, due: CopyRow): Promise<RemoveOutcome> {
  const { qb, options } = context;
  const row = await claimAttempt(context, due, "deleting");
  if (!row) return "skipped";
  try {
    const store = storeOf(options, row.store);
    if (!store.readOnly) await store.storage.delete(row.key);
  } catch (error) {
    options.log("delete-failed", { file: row.file, store: row.store, error });
    await postpone(context, row, error);
    return "failed";
  }
  try {
    await qb.delete(FILE_COPIES, row.id, SYSTEM);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  return "removed";
}

async function removeAll(context: FilesContext, rows: readonly CopyRow[]): Promise<number> {
  // An unfinished transfer may still write its object: a run deletes it when the lease ends.
  const now = rows.filter((row) => !inProgress(context.options, row));
  const outcomes = await Promise.all(now.map((row) => removeCopy(context, row)));
  return rows.length - outcomes.filter((outcome) => outcome === "removed").length;
}

/** Delete a file from the registry and mark its copies, in one transaction. */
async function forget({ qb, options }: FilesContext, id: string): Promise<CopyRow[]> {
  return qb.transaction(async (tx) => {
    await tx.delete(FILES, id, SYSTEM);
    const marked: CopyRow[] = [];
    for (const row of await copiesOf(tx, id)) {
      if (options.stores.get(row.store)?.readOnly) {
        await tx.delete(FILE_COPIES, row.id, SYSTEM);
      } else if (row.state === "deleting") {
        marked.push(row);
      } else {
        const dueAt = inProgress(options, row) ? row.dueAt : later(options, 0);
        const change = { state: "deleting", original: false, lastError: null, dueAt } as const;
        marked.push(await swap(tx, row, change));
      }
    }
    return marked;
  });
}

const ATTEMPTS = 5;

/** Delete a file and every copy we manage. Returns how many objects are left for a later run. */
export async function deleteFile(context: FilesContext, id: string): Promise<number> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await removeAll(context, await forget(context, id));
    } catch (error) {
      if (!isLost(error)) throw error;
      // Deleted before, or a copy changed at the same time: look again.
      if (!(await findFile(context.qb, id))) {
        return (await copiesOf(context.qb, id)).length;
      }
      if (attempt === ATTEMPTS) throw error;
    }
  }
}

/** Delete an object that has no file in the registry. */
export async function deleteObject(context: FilesContext, at: FileLocation): Promise<number> {
  const { qb, options } = context;
  if (storeOf(options, at.store).readOnly) return 0;
  const existing = await copyAt(qb, at);
  if (existing) return removeAll(context, [existing]);
  const { store, key } = at;
  const row = await insertCopy(qb, { store, key, state: "deleting", dueAt: later(options, 0) });
  return removeAll(context, [row]);
}

/** Delete what a write left after its row was deleted: the write took longer than the lease. */
export async function discard(context: FilesContext, at: FileLocation): Promise<void> {
  try {
    if (!(await copyAt(context.qb, at))) await deleteObject(context, at);
  } catch (error) {
    if (!isLost(error)) throw error;
  }
}
