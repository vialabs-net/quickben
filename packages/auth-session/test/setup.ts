import { PGlite } from "@electric-sql/pglite";
import { createQuickben, defineConfig } from "@quickben/core";
import { drizzleAdapter } from "@quickben/db-drizzle/pglite";
import { memoryAdapter } from "@quickben/db-memory";

import { sessionAuth, sessionPlugin } from "../src";

import type { SessionPluginOptions } from "../src";
import type { DatabaseAdapter } from "@quickben/core";

let pglite: Promise<PGlite> | undefined;
let schemas = 0;

/** One PGlite client per test file; each adapter gets its own Postgres schema. */
async function pgliteAdapter(): Promise<DatabaseAdapter> {
  pglite ??= PGlite.create();
  schemas++;
  return drizzleAdapter({ client: await pglite, schema: `t${String(schemas)}`, push: true });
}

export const adapters: [string, () => DatabaseAdapter | Promise<DatabaseAdapter>][] = [
  ["db-memory", () => memoryAdapter()],
  ["pglite", pgliteAdapter],
];

/** A clock the test moves forward. */
export function clock(start = Date.parse("2026-01-01T00:00:00.000Z")) {
  let now = start;
  return {
    now: () => new Date(now),
    advance(seconds: number) {
      now += seconds * 1000;
    },
  };
}

export async function setup(
  db: () => DatabaseAdapter | Promise<DatabaseAdapter>,
  options: Omit<SessionPluginOptions, "now"> = {},
) {
  const time = clock();
  const plugin = sessionPlugin({ ...options, now: time.now });
  const auth = sessionAuth({ plugin });
  const config = defineConfig({ db: await db(), collections: [], plugins: [plugin], auth });
  const qb = await createQuickben(config);
  return { qb, time, auth, config };
}

export function request(cookie?: string): Request {
  return new Request("https://app.test/", cookie ? { headers: { cookie } } : {});
}

/** The `name=value` part of a `Set-Cookie` value. */
export function cookiePair(setCookie: string): string {
  return setCookie.split(";")[0] ?? "";
}
