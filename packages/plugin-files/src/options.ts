import { ConfigError, pluginState } from "@quickben/core";
import pLimit from "p-limit";

import type { Quickben, RequestContext, StorageAdapter } from "@quickben/core";
import type { LimitFunction } from "p-limit";

/** Slugs of the collections the plugin adds. */
export const FILES = "files";
export const FILE_COPIES = "file_copies";

/** Trusted server code: no user, access rules skipped. */
export const SYSTEM: RequestContext = { user: null, overrideAccess: true };

/** A named store. */
export interface FileStore {
  storage: StorageAdapter;
  /** The library never writes to it or deletes from it. */
  readOnly?: boolean;
  /** Transfers with this store at the same time, per process. `open` does not wait. Default 4. */
  concurrency?: number;
}

/** What to do with the files of one kind. */
export interface FileRule {
  /** Where `put` writes and `copy` copies to. Not a read-only store. */
  store: string;
  /**
   * Days to keep a file, counted from the day it entered the registry. With `disposable`, days to
   * keep a copy, counted from the day it was made. Default: forever.
   */
  keepDays?: number;
  /** Copies can be dropped, because the original is in another store. */
  disposable?: boolean;
  /**
   * Every this many days, look for the originals kept in read-only stores and mark the missing
   * ones. Default: never.
   */
  checkOriginalDays?: number;
  /** Delete a file when its original is still missing `graceDays` after it was marked. */
  deleteMissing?: boolean;
}

/** A problem the caller does not see, such as an unreadable copy when another one opened. */
export type FilesLog = (event: string, data: Record<string, unknown>) => void;

/** Options of `files()`. */
export interface FilesOptions {
  /** Stores by name. The registry keeps the names: do not rename a store in use. */
  stores: Readonly<Record<string, FileStore>>;
  /** Rules by kind of file. */
  rules: Readonly<Record<string, FileRule>>;
  /** Days the old copy is kept after a move, and a file after its original is missing. Default 7. */
  graceDays?: number;
  /**
   * Largest share of the originals checked in a store that may be missing. Above it, a run marks
   * and deletes nothing in that store. Default 0.1.
   */
  maxMissingShare?: number;
  /** The share applies from this many missing originals. Default 10. */
  minMissing?: number;
  /**
   * Minutes one transfer or delete may take. After that, the next run takes it over. Must be
   * longer than the slowest request to a store. Default 15.
   */
  leaseMinutes?: number;
  /** Default: `console.warn`. */
  log?: FilesLog;
  /** Clock. Default `() => new Date()`. */
  now?: () => Date;
}

export interface ResolvedStore {
  readonly name: string;
  readonly storage: StorageAdapter;
  readonly readOnly: boolean;
  readonly limit: LimitFunction;
}

type Defaulted = "maxMissingShare" | "minMissing" | "log" | "now";

export interface ResolvedFiles extends Readonly<Required<Pick<FilesOptions, Defaulted>>> {
  readonly stores: ReadonlyMap<string, ResolvedStore>;
  readonly rules: ReadonlyMap<string, FileRule>;
  readonly graceMs: number;
  readonly leaseMs: number;
}

const MINUTE_MS = 60_000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

function positive(path: string, value: number | undefined): void {
  if (value !== undefined && !(Number.isFinite(value) && value > 0)) {
    throw new ConfigError(`files: ${path} must be a positive number`);
  }
}

function resolveStore(name: string, store: FileStore): ResolvedStore {
  if (!/^[\w-]{1,60}$/.test(name)) throw new ConfigError(`files: invalid store name "${name}"`);
  positive(`stores.${name}.concurrency`, store.concurrency);
  return {
    name,
    storage: store.storage,
    readOnly: store.readOnly ?? false,
    limit: pLimit(store.concurrency ?? 4),
  };
}

export function resolveOptions(options: FilesOptions): ResolvedFiles {
  const stores = new Map(
    Object.entries(options.stores).map(([name, store]) => [name, resolveStore(name, store)]),
  );
  const rules = new Map(Object.entries(options.rules));
  for (const [kind, rule] of rules) {
    const store = stores.get(rule.store);
    if (!store || store.readOnly) {
      throw new ConfigError(`files: rule "${kind}" needs a store that can be written`);
    }
    positive(`rules.${kind}.keepDays`, rule.keepDays);
    positive(`rules.${kind}.checkOriginalDays`, rule.checkOriginalDays);
  }
  for (const name of ["graceDays", "leaseMinutes", "maxMissingShare", "minMissing"] as const) {
    positive(name, options[name]);
  }
  return {
    stores,
    rules,
    graceMs: (options.graceDays ?? 7) * DAY_MS,
    maxMissingShare: options.maxMissingShare ?? 0.1,
    minMissing: options.minMissing ?? 10,
    leaseMs: (options.leaseMinutes ?? 15) * MINUTE_MS,
    log:
      options.log ??
      ((event, data) => {
        console.warn(`files: ${event}`, data);
      }),
    now: options.now ?? (() => new Date()),
  };
}

const state = pluginState<ResolvedFiles>("@quickben/plugin-files");

export function register(qb: Quickben, resolved: ResolvedFiles): void {
  state.set(qb.config, resolved);
}

export function getOptions(qb: Quickben): ResolvedFiles {
  const resolved = state.get(qb.config);
  if (!resolved) throw new ConfigError("The files plugin is not installed in this config");
  return resolved;
}

export function storeOf(options: ResolvedFiles, name: string): ResolvedStore {
  const store = options.stores.get(name);
  if (!store) throw new ConfigError(`files: unknown store "${name}"`);
  return store;
}

export function writableStore(options: ResolvedFiles, name: string): ResolvedStore {
  const store = storeOf(options, name);
  if (store.readOnly) throw new ConfigError(`files: store "${name}" is read-only`);
  return store;
}

export function ruleOf(options: ResolvedFiles, kind: string): FileRule {
  const rule = options.rules.get(kind);
  if (!rule) throw new ConfigError(`files: no rule for the kind "${kind}"`);
  return rule;
}
