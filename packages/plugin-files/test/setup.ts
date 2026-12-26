import { PGlite } from "@electric-sql/pglite";
import { createQuickben, defineConfig, memoryStorage } from "@quickben/core";
import { drizzleAdapter as pgliteDrizzle } from "@quickben/db-drizzle/pglite";
import { drizzleAdapter as postgresDrizzle } from "@quickben/db-drizzle/postgres";
import { memoryAdapter } from "@quickben/db-memory";
import pg from "pg";
import { afterEach } from "vitest";

import { files, getFiles } from "../src";

import type { FileRule, FilesOptions, FileStore } from "../src";
import type { DatabaseAdapter, StorageAdapter } from "@quickben/core";

const url = process.env.QUICKBEN_TEST_POSTGRES_URL;
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

/** Returns a function that opens one more connection to the same, empty database. */
type Database = () => () => DatabaseAdapter;
let schemas = 0;
function newSchema(): string {
  schemas += 1;
  return `files_${String(process.pid)}_${String(schemas)}`;
}

export const memory: Database = () => {
  const adapter = memoryAdapter();
  return () => adapter;
};

const client = await PGlite.create();
const pglite: Database = () => {
  const schema = newSchema();
  return () => pgliteDrizzle({ client, schema, push: true });
};

const postgres = (server: string): Database => {
  return () => {
    const schema = newSchema();
    cleanups.push(async () => {
      const admin = new pg.Client({ connectionString: server });
      await admin.connect();
      await admin.query(`drop schema if exists "${schema}" cascade`);
      await admin.end();
    });
    return () => {
      const adapter = postgresDrizzle({ url: server, schema, push: true, pool: { max: 4 } });
      cleanups.push(async () => adapter.close?.());
      return adapter;
    };
  };
};

export const databases: [string, Database][] = [
  ["db-memory", memory],
  ["pglite", pglite],
  ...(url ? [["postgres", postgres(url)] as [string, Database]] : []),
];

type Operation = "put" | "get" | "head" | "delete";

/** A store in memory that records its calls and fails on demand. */
export function testStore() {
  const memory = memoryStorage();
  const broken = new Set<Operation>();
  const calls: string[] = [];
  /** Each call lasts `ms`. */
  const active = { now: 0, most: 0, ms: 1 };
  /** `corrupt`: writes other bytes. `hang`: writes and never answers, like a killed process. */
  let held: Promise<void> | undefined;
  const mode: { put?: "corrupt" | "hang" } = {};
  const call = async <T>(operation: Operation, key: string, work: () => Promise<T>) => {
    calls.push(`${operation} ${key}`);
    active.now += 1;
    active.most = Math.max(active.most, active.now);
    await new Promise((done) => setTimeout(done, active.ms));
    active.now -= 1;
    if (broken.has(operation)) throw new Error(`${operation} is broken`);
    return work();
  };
  const storage: StorageAdapter = {
    ...memory,
    put: (key, bytes, options) =>
      call("put", key, async () => {
        await held;
        await memory.put(key, mode.put === "corrupt" ? bytes.slice(1) : bytes, options);
        if (mode.put === "hang") await new Promise(() => undefined);
      }),
    get: (key) => call("get", key, () => memory.get(key)),
    head: (key) => call("head", key, () => memory.head(key)),
    delete: (key) => call("delete", key, () => memory.delete(key)),
  };
  /** Make writes wait until the returned function is called. */
  const hold = () => {
    let release: () => void = () => undefined;
    held = new Promise((done) => {
      release = done;
    });
    return () => {
      release();
    };
  };
  const count = (operation: Operation) =>
    calls.filter((entry) => entry.startsWith(`${operation} `)).length;
  return { storage, objects: memory.objects, broken, calls, count, mode, hold, active };
}

const MINUTE = 60_000;

/** Stores (`main`, `next`, `third` and the read-only `archive`) and a clock the test moves. */
export async function setup(
  database: Database,
  rules: Record<string, FileRule> = {
    report: { store: "main" },
    scan: { store: "main", disposable: true },
  },
  options: Partial<FilesOptions> = {},
) {
  const main = testStore();
  const next = testStore();
  const archive = testStore();
  const connect = database();
  const logged: string[] = [];
  let time = Date.now();
  const stores: Record<string, FileStore> = {
    main,
    next,
    third: testStore(),
    archive: { storage: archive.storage, readOnly: true, concurrency: 2 },
  };
  /** One more process: its own connection and its own limits. */
  const start = async (other: Partial<FilesOptions> = {}) => {
    const plugin = files({
      stores,
      rules,
      log: (event) => logged.push(event),
      now: () => new Date(time),
      ...options,
      ...other,
    });
    const qb = await createQuickben(
      defineConfig({ db: connect(), collections: [], plugins: [plugin] }),
    );
    return { qb, files: getFiles(qb) };
  };
  const first = await start();
  return {
    ...first,
    start,
    main,
    next,
    archive,
    logged,
    minutes: (count: number) => {
      time += count * MINUTE;
    },
    days: (count: number) => {
      time += count * 24 * 60 * MINUTE;
    },
  };
}

export const bytes = (text: string) => new TextEncoder().encode(text);

export const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
