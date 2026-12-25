import { drizzleAdapter as pglite } from "@quickben/db-drizzle/pglite";
import { drizzleAdapter as postgres } from "@quickben/db-drizzle/postgres";
import { memoryAdapter } from "@quickben/db-memory";
import pg from "pg";
import { afterAll, afterEach } from "vitest";

import type { DatabaseAdapter } from "@quickben/core";

/**
 * Every kind of database, each connection with an empty one. PostgreSQL needs
 * `QUICKBEN_TEST_POSTGRES_URL`, and each test file its own `schema`.
 */
export function databases(schema: string): [string, () => Promise<DatabaseAdapter>][] {
  const url = process.env.QUICKBEN_TEST_POSTGRES_URL;
  const pool = url ? new pg.Pool({ connectionString: url }) : null;
  const opened: DatabaseAdapter[] = [];
  const keep = (db: DatabaseAdapter) => {
    opened.push(db);
    return db;
  };
  const empty = () => pool?.query(`drop schema if exists "${schema}" cascade`);
  // The connections of all the tests are more than PostgreSQL takes.
  afterEach(async () => {
    for (const db of opened.splice(0)) await db.close?.();
  });
  afterAll(async () => {
    await empty();
    await pool?.end();
  });
  return [
    ["memory", () => Promise.resolve(memoryAdapter())],
    ["pglite", () => Promise.resolve(keep(pglite({ push: true })))],
    ...(url
      ? [
          [
            "postgres",
            async () => {
              await empty();
              return keep(postgres({ url, schema, push: true }));
            },
          ] satisfies [string, () => Promise<DatabaseAdapter>],
        ]
      : []),
  ];
}
