/** Rows of the registry and the operations that keep them correct under parallel calls. */
import { ConflictError, fileExtensions, NotFoundError } from "@quickben/core";

import { FILE_COPIES, FILES, SYSTEM } from "./options";

import type { COPY_STATES } from "./collections";
import type { ResolvedFiles } from "./options";
import type { Quickben } from "@quickben/core";

/** An object in a store. */
export interface FileLocation {
  store: string;
  key: string;
}

/** The id of a file, or the place of an object, in the registry or not. */
export type FileRef = string | FileLocation;

export interface FileRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string | null;
  readonly mime: string | null;
  readonly size: number | null;
  readonly sha256: string | null;
  readonly createdAt: string;
}

export interface CopyRow {
  readonly id: string;
  readonly file: string | null;
  readonly kind: string | null;
  readonly store: string;
  readonly key: string;
  readonly state: (typeof COPY_STATES)[number];
  readonly original: boolean;
  readonly verifiedAt: string | null;
  readonly missingSince: string | null;
  readonly dueAt: string | null;
  readonly attempts: number;
  readonly lastError: string | null;
}

export type CopyData = Partial<Omit<CopyRow, "id">> & Pick<CopyRow, "store" | "key" | "state">;

export interface FilesContext {
  readonly qb: Quickben;
  readonly options: ResolvedFiles;
}

export const locationOf = ({ store, key }: FileLocation): string => `${store}:${key}`;

export const defaultKey = (kind: string, id: string, mime: string | null): string =>
  `${kind}/${id}${(mime && fileExtensions[mime]) ?? ""}`;

export const later = (options: ResolvedFiles, ms: number): string =>
  new Date(options.now().getTime() + ms).toISOString();

const equals = (field: string, value: string) => ({ field, op: "eq", value }) as const;

export async function findFile(qb: Quickben, id: string): Promise<FileRow | null> {
  return (await qb.db.findOne({
    collection: FILES,
    where: equals("id", id),
  })) as unknown as FileRow | null;
}

export async function copiesOf(qb: Quickben, file: string): Promise<CopyRow[]> {
  return (await qb.db.find({
    collection: FILE_COPIES,
    where: equals("file", file),
    sort: [{ field: "id", direction: "asc" }],
  })) as unknown as CopyRow[];
}

export async function copyAt(qb: Quickben, at: FileLocation): Promise<CopyRow | null> {
  return (await qb.db.findOne({
    collection: FILE_COPIES,
    where: equals("location", locationOf(at)),
  })) as unknown as CopyRow | null;
}

/** What the registry knows about `ref`. Without a file, `copies` has the row at that place. */
export async function locate(
  qb: Quickben,
  ref: FileRef,
): Promise<{ file: FileRow | null; copies: CopyRow[] }> {
  const at = typeof ref === "string" ? null : await copyAt(qb, ref);
  const id = typeof ref === "string" ? ref : at?.file;
  const file = id ? await findFile(qb, id) : null;
  if (file) return { file, copies: await copiesOf(qb, file.id) };
  return { file: null, copies: at ? [at] : [] };
}

export async function insertCopy(qb: Quickben, data: CopyData): Promise<CopyRow> {
  const row = await qb.create(FILE_COPIES, { ...data, location: locationOf(data) }, SYSTEM);
  return row as unknown as CopyRow;
}

/**
 * Replace a copy row, inside a transaction. The deleted row is the lock: when two calls hold the
 * same row, one gets the new row and the other throws `NotFoundError`. It works on every
 * database adapter, which a conditional update does not.
 */
export async function swap(tx: Quickben, row: CopyRow, change: Partial<CopyRow>): Promise<CopyRow> {
  await tx.delete(FILE_COPIES, row.id, SYSTEM);
  const { file, kind, store, key, state, original, verifiedAt, dueAt, attempts, lastError } = {
    ...row,
    ...change,
  };
  return insertCopy(tx, {
    file,
    kind,
    store,
    key,
    state,
    original,
    verifiedAt,
    dueAt,
    attempts,
    lastError,
  });
}

export const isLost = (error: unknown): boolean =>
  error instanceof NotFoundError || error instanceof ConflictError;

/** {@link swap} in its own transaction. `null` when another call changed the row first. */
export async function claim(
  qb: Quickben,
  row: CopyRow,
  change: Partial<CopyRow>,
): Promise<CopyRow | null> {
  try {
    return await qb.transaction((tx) => swap(tx, row, change));
  } catch (error) {
    if (isLost(error)) return null;
    throw error;
  }
}

/** Take a due row for one attempt. */
export const claimAttempt = (
  { qb, options }: FilesContext,
  row: CopyRow,
  state: "copying" | "deleting",
): Promise<CopyRow | null> =>
  claim(qb, row, { state, dueAt: later(options, options.leaseMs), lastError: null });

const MAX_BACKOFF_MINUTES = 24 * 60;

/** Give a claimed row back after a failure, to try again later. `false` when it was lost. */
export async function postpone(
  { qb, options }: FilesContext,
  row: CopyRow,
  error: unknown,
): Promise<boolean> {
  const minutes = Math.min(5 * 2 ** row.attempts, MAX_BACKOFF_MINUTES);
  const postponed = await claim(qb, row, {
    attempts: row.attempts + 1,
    lastError: errorText(error),
    dueAt: later(options, minutes * 60_000),
  });
  return postponed !== null;
}

export const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const errorText = (error: unknown): string => asError(error).message.slice(0, 500);

/** Whether another call may still be writing or deleting the object. */
export function inProgress(options: ResolvedFiles, row: CopyRow): boolean {
  return (
    (row.state === "copying" || row.state === "deleting") &&
    row.lastError === null &&
    row.dueAt !== null &&
    Date.parse(row.dueAt) > options.now().getTime()
  );
}

/** The copies that can be read, in the order to try them: the stores we manage come first. */
export function readable(options: ResolvedFiles, copies: readonly CopyRow[]): CopyRow[] {
  const rank = (row: CopyRow) =>
    (row.state === "retired" ? 2 : 0) + (options.stores.get(row.store)?.readOnly ? 1 : 0);
  return copies
    .filter(
      (row) => (row.state === "ready" || row.state === "retired") && options.stores.has(row.store),
    )
    .sort((a, b) => rank(a) - rank(b));
}
