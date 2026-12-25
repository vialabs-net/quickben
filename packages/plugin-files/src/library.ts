import { cleanFileName, ConflictError, detectMime, NotFoundError, sha256Hex } from "@quickben/core";

import { getOptions, ruleOf, storeOf, writableStore } from "./options";
import {
  asError,
  copyAt,
  defaultKey,
  insertCopy,
  isLost,
  later,
  locate,
  readable,
  swap,
} from "./registry";
import { deleteFile, deleteObject, discard } from "./remove";
import { moveAll, run } from "./run";
import { createFile, lockFile, transfer } from "./transfer";

import type { CopyRow, FileLocation, FileRef, FileRow, FilesContext } from "./registry";
import type { MoveAllOptions, MoveAllReport, RunOptions } from "./run";
import type { RunReport } from "./step";
import type { TransferOptions } from "./transfer";
import type { Quickben, SignedUrlOptions, StorageAdapter } from "@quickben/core";

/** A file and where its bytes are. */
export interface FileInfo extends FileRow {
  copies: readonly (Pick<CopyRow, "state" | "original" | "verifiedAt" | "missingSince"> &
    FileLocation)[];
}

export interface PutInput {
  /** Kind of file: the name of a rule. */
  kind: string;
  bytes: Uint8Array;
  name?: string;
  /** Default: found from the first bytes. */
  mime?: string;
  /** Default `<kind>/<id><extension>`. */
  key?: string;
}

export interface RegisterInput {
  kind: string;
  /** Where the file is already. The first one is the original. */
  copies: readonly [FileLocation, ...FileLocation[]];
  name?: string;
  mime?: string;
  size?: number;
}

/** An open file. `id` is `null` for an object that is not in the registry. */
export interface OpenFile {
  id: string | null;
  name: string | null;
  mime: string | null;
  size: number;
  /** The store that answered. */
  store: string;
  body: ReadableStream<Uint8Array>;
}

/** Files by id or by place, whatever store they are in. It checks no user access. */
export interface FileLibrary {
  /** Store a new file in the store of its rule. */
  put(input: PutInput): Promise<FileInfo>;
  /**
   * Add files that are already in a store, without reading them. Registering a place again
   * returns the same file and adds the copies it did not have.
   */
  register(input: RegisterInput): Promise<FileInfo>;
  /** The registry entry, or `null`. */
  info(ref: FileRef): Promise<FileInfo | null>;
  /** Read a file. When a copy fails, the next one is tried. `NotFoundError` when none has it. */
  open(ref: FileRef): Promise<OpenFile>;
  /** A URL signed by a store that has the file, or `null` when no store can sign. */
  link(ref: FileRef, options?: SignedUrlOptions): Promise<{ url: string; expiresAt: Date } | null>;
  /** Make a verified copy. Does nothing when the destination has one. */
  copy(ref: FileRef, options?: TransferOptions): Promise<FileInfo>;
  /** Make a verified copy the original. The old one is deleted after `graceDays`. */
  move(ref: FileRef, options: TransferOptions & { to: string }): Promise<FileInfo>;
  /** Move the originals of a store, one page per call. */
  moveAll(options: MoveAllOptions): Promise<MoveAllReport>;
  /**
   * Delete a file and its copies, except those in read-only stores. A missing file is not an
   * error. `pending`: objects that a later `run` deletes.
   */
  delete(ref: FileRef): Promise<{ pending: number }>;
  /** Continue stopped transfers, retry deletes and apply the rules. Call it periodically. */
  run(options?: RunOptions): Promise<RunReport>;
}

const toInfo = (file: FileRow, copies: readonly CopyRow[]): FileInfo => {
  const { id, kind, name, mime, size, sha256, createdAt } = file;
  const places = copies.map(({ store, key, state, original, verifiedAt, missingSince }) => {
    return { store, key, state, original, verifiedAt, missingSince };
  });
  return { id, kind, name, mime, size, sha256, createdAt, copies: places };
};

async function info({ qb }: FilesContext, ref: FileRef): Promise<FileInfo | null> {
  const { file, copies } = await locate(qb, ref);
  return file && toInfo(file, copies);
}

async function mustInfo(context: FilesContext, id: string): Promise<FileInfo> {
  const found = await info(context, id);
  if (!found) throw new NotFoundError("The file does not exist");
  return found;
}

async function put(context: FilesContext, input: PutInput): Promise<FileInfo> {
  const { qb, options } = context;
  const { kind, bytes } = input;
  const { name: store, storage } = writableStore(options, ruleOf(options, kind).store);
  const mime = input.mime ?? detectMime(bytes);
  const sha256 = await sha256Hex(bytes);
  const name = input.name === undefined ? null : cleanFileName(input.name);
  const { id, row } = await qb.transaction(async (tx) => {
    const data = { kind, name, mime, size: bytes.byteLength, sha256 };
    const { id: file } = await createFile(tx, data);
    const key = input.key ?? defaultKey(kind, file, mime);
    const dueAt = later(options, options.leaseMs);
    const copy = { file, kind, store, key, state: "copying", original: true, dueAt } as const;
    return { id: file, row: await insertCopy(tx, copy) };
  });
  try {
    await storage.put(row.key, bytes, { contentType: mime });
    await qb.transaction(async (tx) => {
      await lockFile(tx, id);
      await swap(tx, row, { state: "ready", dueAt: null });
    });
  } catch (error) {
    await deleteFile(context, id);
    await discard(context, row);
    throw error;
  }
  return mustInfo(context, id);
}

async function register(context: FilesContext, input: RegisterInput): Promise<FileInfo> {
  const { qb, options } = context;
  const { kind, copies, name = null, mime = null, size = null } = input;
  ruleOf(options, kind);
  for (const { store } of copies) storeOf(options, store);
  const known = await Promise.all(copies.map((at) => copyAt(qb, at)));
  const rows = known.filter((row) => row !== null);
  const owner = rows[0]?.file;
  if (rows.some((row) => row.file !== owner || row.state === "deleting")) {
    throw new ConflictError("A copy belongs to another file or is being deleted");
  }
  const missing = copies.filter((_, index) => known[index] === null);
  if (owner && missing.length === 0) return mustInfo(context, owner);
  const id = await qb.transaction(async (tx) => {
    const file = owner
      ? await lockFile(tx, owner)
      : await createFile(tx, { kind, name: name && cleanFileName(name), mime, size });
    for (const { store, key } of missing) {
      const original = !owner && store === copies[0].store && key === copies[0].key;
      const copyKind = owner ? (rows[0]?.kind ?? kind) : kind;
      await insertCopy(tx, { file: file.id, kind: copyKind, store, key, state: "ready", original });
    }
    return file.id;
  });
  return mustInfo(context, id);
}

/**
 * The first result of `attempt` over the copies of `ref`. A place that is not in the registry is
 * its only copy. `null` when every attempt was `null`; a failure is thrown after the last copy.
 */
async function firstCopy<T>(
  { qb, options }: FilesContext,
  ref: FileRef,
  attempt: (storage: StorageAdapter, at: FileLocation, file: FileRow | null) => Promise<T | null>,
): Promise<T | null> {
  const { file, copies } = await locate(qb, ref);
  if (!file && (typeof ref === "string" || copies.length > 0)) {
    throw new NotFoundError("The file does not exist");
  }
  let failure: Error | undefined;
  for (const at of typeof ref === "string" || file ? readable(options, copies) : [ref]) {
    const { storage } = storeOf(options, at.store);
    try {
      const result = await attempt(storage, at, file);
      if (result) return result;
    } catch (error) {
      failure ??= asError(error);
      options.log("copy-failed", { file: file?.id ?? null, store: at.store, error });
    }
  }
  if (failure) throw failure;
  return null;
}

async function open(context: FilesContext, ref: FileRef): Promise<OpenFile> {
  const opened = await firstCopy(context, ref, async (storage, { store, key }, file) => {
    const object = await storage.get(key);
    if (object) {
      const { size, body, contentType } = object;
      const { id = null, name = null, mime } = file ?? {};
      return { id, name, mime: mime ?? contentType, size, store, body };
    }
    if (file) context.options.log("copy-missing", { file: file.id, store });
    return null;
  });
  if (!opened) throw new NotFoundError("No store has the file");
  return opened;
}

function link(context: FilesContext, ref: FileRef, signing: SignedUrlOptions = {}) {
  const { expiresIn = 300 } = signing;
  const expiresAt = new Date(context.options.now().getTime() + expiresIn * 1000);
  return firstCopy(context, ref, async (storage, { key }) => {
    if (!storage.signedUrl) return null;
    return { url: await storage.signedUrl(key, { ...signing, expiresIn }), expiresAt };
  });
}

/** The library of an instance. Throws `ConfigError` when the plugin is not installed. */
export function getFiles(qb: Quickben): FileLibrary {
  const context: FilesContext = { qb, options: getOptions(qb) };
  return {
    put: (input) => put(context, input),
    async register(input) {
      try {
        return await register(context, input);
      } catch (error) {
        // Another call registered or deleted one of the places first.
        if (isLost(error)) return register(context, input);
        throw error;
      }
    },
    info: (ref) => info(context, ref),
    open: (ref) => open(context, ref),
    link: (ref, signing) => link(context, ref, signing),
    copy: async (ref, input = {}) => mustInfo(context, await transfer(context, ref, input, false)),
    move: async (ref, input) => mustInfo(context, await transfer(context, ref, input, true)),
    moveAll: (input) => moveAll(context, input),
    async delete(ref) {
      const id = typeof ref === "string" ? ref : (await copyAt(qb, ref))?.file;
      if (id) return { pending: await deleteFile(context, id) };
      return { pending: typeof ref === "string" ? 0 : await deleteObject(context, ref) };
    },
    run: (input) => run(context, input),
  };
}
