/** Copies and moves: read a copy, write the new one, check its hash, then change the registry. */
import {
  ConflictError,
  detectMime,
  NotFoundError,
  sha256Hex,
  streamToBytes,
  ValidationError,
} from "@quickben/core";

import { FILE_COPIES, FILES, ruleOf, storeOf, SYSTEM, writableStore } from "./options";
import {
  asError,
  claimAttempt,
  copiesOf,
  defaultKey,
  inProgress,
  insertCopy,
  isLost,
  later,
  locate,
  postpone,
  readable,
  swap,
} from "./registry";
import { deleteFile, discard, removeCopy } from "./remove";

import type { CopyRow, FileRef, FileRow, FilesContext } from "./registry";
import type { Quickben } from "@quickben/core";

/** Options of `copy` and `move`. */
export interface TransferOptions {
  /** The destination. `copy`: the store of the kind's rule. */
  to?: string;
  /** The key in the destination. Default `<kind>/<id><extension>`. */
  key?: string;
  /** Needed when `ref` is a place that is not in the registry. */
  kind?: string;
  /** Name of a file that is not in the registry. */
  name?: string;
}

const busy = () => new ConflictError("The file is being copied, moved or deleted");

/** Lock the file until the transaction ends, so changes to its copies happen one at a time. */
export async function lockFile(
  tx: Quickben,
  id: string,
  data: Partial<FileRow> = {},
): Promise<FileRow> {
  return (await tx.update(FILES, id, data, SYSTEM)) as unknown as FileRow;
}

export const createFile = async (tx: Quickben, data: Partial<FileRow>): Promise<FileRow> =>
  (await tx.create(FILES, data, SYSTEM)) as unknown as FileRow;

async function makeOriginal(
  { options }: FilesContext,
  tx: Quickben,
  copies: readonly CopyRow[],
  next: CopyRow,
): Promise<void> {
  for (const row of copies) {
    // Another move may still be writing: the last one to finish has the original.
    if (!row.original || row.id === next.id || row.state !== "ready") continue;
    if (options.stores.get(row.store)?.readOnly) {
      await tx.update(FILE_COPIES, row.id, { original: false }, SYSTEM);
    } else {
      const dueAt = later(options, options.graceMs);
      await swap(tx, row, { state: "retired", original: false, dueAt });
    }
  }
}

interface Started {
  file: FileRow;
  /** The file entered the registry with this call. */
  created: boolean;
  /** The copy to complete, or `null` when there is nothing left to do. */
  row: CopyRow | null;
}

async function start(
  context: FilesContext,
  ref: FileRef,
  input: TransferOptions,
  original: boolean,
): Promise<Started> {
  const { qb, options } = context;
  const found = await locate(qb, ref);
  if (!found.file && (typeof ref === "string" || found.copies.length > 0)) {
    throw new NotFoundError("The file does not exist");
  }
  const kind = found.file?.kind ?? input.kind;
  if (kind === undefined) {
    throw new ValidationError([{ path: "kind", message: "Required for a file not registered" }]);
  }
  const to = writableStore(options, input.to ?? ruleOf(options, kind).store);
  return qb.transaction(async (tx) => {
    const file = found.file
      ? await lockFile(tx, found.file.id)
      : await createFile(tx, { kind, name: input.name ?? null });
    if (!found.file && typeof ref !== "string") {
      const { store, key } = ref;
      storeOf(options, store);
      await insertCopy(tx, { file: file.id, kind, store, key, state: "ready", original: true });
    }
    const copies = await copiesOf(tx, file.id);
    const inStore = copies.filter((row) => row.store === to.name);
    const current = inStore.find((row) => row.state === "ready") ?? inStore[0];
    if (current?.state === "ready" && (!original || current.original || current.verifiedAt)) {
      if (original && !current.original) {
        await tx.update(FILE_COPIES, current.id, { original: true }, SYSTEM);
        await makeOriginal(context, tx, copies, current);
      }
      return { file, created: false, row: null };
    }
    if (current && inProgress(options, current)) throw busy();
    const change = {
      state: "copying",
      original,
      verifiedAt: null,
      dueAt: later(options, options.leaseMs),
      attempts: 0,
      lastError: null,
    } as const;
    const key = input.key ?? defaultKey(kind, file.id, file.mime);
    const row = current
      ? await swap(tx, current, change)
      : await insertCopy(tx, { file: file.id, kind, store: to.name, key, ...change });
    return { file, created: !found.file, row };
  });
}

interface Source {
  row: CopyRow;
  bytes: Uint8Array;
  mime: string;
  sha256: string;
}

async function readSource(
  { options }: FilesContext,
  file: FileRow,
  copies: readonly CopyRow[],
): Promise<Source> {
  let failure: Error | undefined;
  for (const row of readable(options, copies)) {
    try {
      const { limit, storage } = storeOf(options, row.store);
      const read = await limit(async () => {
        const object = await storage.get(row.key);
        return object && { bytes: await streamToBytes(object.body), type: object.contentType };
      });
      if (!read) continue;
      const sha256 = await sha256Hex(read.bytes);
      if (file.sha256 === null || file.sha256 === sha256) {
        const declared = read.type === "application/octet-stream" ? null : read.type;
        const mime = file.mime ?? declared ?? detectMime(read.bytes);
        return { row, bytes: read.bytes, mime, sha256 };
      }
      failure ??= new Error(`The copy in "${row.store}" does not match the hash of the file`);
    } catch (error) {
      failure ??= asError(error);
    }
  }
  throw failure ?? new NotFoundError(`No store has the bytes of file "${file.id}"`);
}

async function finish(
  context: FilesContext,
  file: FileRow,
  row: CopyRow,
  { row: from, bytes, mime, sha256 }: Source,
): Promise<void> {
  const { qb, options } = context;
  const verifiedAt = options.now().toISOString();
  try {
    await qb.transaction(async (tx) => {
      await lockFile(tx, file.id, { sha256, mime, size: bytes.byteLength });
      const ready = await swap(tx, row, { state: "ready", dueAt: null, verifiedAt, attempts: 0 });
      const copies = await copiesOf(tx, file.id);
      if (copies.some(({ id }) => id === from.id)) {
        await tx.update(FILE_COPIES, from.id, { verifiedAt }, SYSTEM);
      }
      if (row.original) await makeOriginal(context, tx, copies, ready);
    });
  } catch (error) {
    // The file was deleted meanwhile, or the lease ended and another run has the copy.
    throw isLost(error) ? busy() : error;
  }
}

/** Write a claimed `copying` row, compare the hash by reading it back, and make it `ready`. */
export async function complete(context: FilesContext, file: FileRow, row: CopyRow): Promise<void> {
  const { qb, options } = context;
  try {
    const source = await readSource(context, file, await copiesOf(qb, file.id));
    const { limit, storage } = writableStore(options, row.store);
    await limit(async () => {
      if (!inProgress(options, row)) throw busy();
      await storage.put(row.key, source.bytes, { contentType: source.mime });
      const written = await storage.getBytes(row.key);
      if (!written || (await sha256Hex(written)) !== source.sha256) {
        throw new Error(`The copy written to "${row.store}" does not match the hash of the file`);
      }
    });
    await finish(context, file, row, source);
  } catch (error) {
    if (!(await postpone(context, row, error))) await discard(context, row);
    throw error;
  }
}

/** Compare a registered copy that was never read with another one, so that a move can use it. */
async function verify(context: FilesContext, ref: FileRef, to: string): Promise<void> {
  const { qb, options } = context;
  const { file, copies } = await locate(qb, ref);
  const row = copies.find(({ store, state }) => store === to && state === "ready");
  if (!file || !row || row.original || row.verifiedAt) return;
  const others = copies.filter((copy) => copy !== row);
  const { bytes, mime, sha256 } = await readSource(context, file, others);
  const { limit, storage } = storeOf(options, to);
  const written = await limit(() => storage.getBytes(row.key));
  if (!written || (await sha256Hex(written)) !== sha256) return;
  await qb.transaction(async (tx) => {
    await lockFile(tx, file.id, { sha256, mime, size: bytes.byteLength });
    await tx.update(FILE_COPIES, row.id, { verifiedAt: later(options, 0) }, SYSTEM);
  });
}

/** Copy or move. Returns the id of the file. */
export async function transfer(
  context: FilesContext,
  ref: FileRef,
  input: TransferOptions,
  original: boolean,
): Promise<string> {
  let started: Started;
  try {
    if (original && input.to) await verify(context, ref, input.to);
    started = await start(context, ref, input, original);
  } catch (error) {
    // Another call registered or changed the file first.
    if (isLost(error) && (await locate(context.qb, ref)).file) throw busy();
    throw error;
  }
  const { file, created, row } = started;
  if (!row) return file.id;
  try {
    await complete(context, file, row);
  } catch (error) {
    // There is no object at the place: forget it.
    if (created && error instanceof NotFoundError) await deleteFile(context, file.id);
    throw error;
  }
  return file.id;
}

/** Take over a transfer that stopped or failed. `false` when another run has it. */
export async function resume(context: FilesContext, due: CopyRow): Promise<boolean> {
  const { file, copies } = await locate(context.qb, due.file ?? "");
  if (!file) return (await removeCopy(context, due)) !== "skipped";
  if (!copies.some(({ state }) => state === "ready" || state === "retired")) {
    // An upload that never finished. Its caller did not get the id.
    await deleteFile(context, file.id);
    return true;
  }
  const row = await claimAttempt(context, due, "copying");
  if (!row) return false;
  await complete(context, file, row);
  return true;
}
