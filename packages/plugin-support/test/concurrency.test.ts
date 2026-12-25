/** Requests and runs at the same time, on every kind of database. */
import { drizzleAdapter as pglite } from "@quickben/db-drizzle/pglite";
import { drizzleAdapter as postgres } from "@quickben/db-drizzle/postgres";
import { memoryAdapter } from "@quickben/db-memory";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import {
  addNote,
  closeIncident,
  createIncident,
  mergeCauses,
  runSupport,
  sendGroupReply,
  sendReply,
  setSeverity,
  textToDocument,
} from "../src";

import { actionsIn, causeByCode, eventsIn, incidentsIn, onlyIncident, typesIn } from "./read";
import { actor, second, setup } from "./setup";

import type { DatabaseAdapter } from "@quickben/core";

const url = process.env.QUICKBEN_TEST_POSTGRES_URL;
const schema = "support_test";
const pool = url ? new pg.Pool({ connectionString: url }) : null;
const opened: DatabaseAdapter[] = [];

afterAll(async () => {
  for (const db of opened) await db.close?.();
  await pool?.query(`drop schema if exists "${schema}" cascade`);
  await pool?.end();
});

const adapters: [string, () => Promise<DatabaseAdapter>][] = [
  ["memory", () => Promise.resolve(memoryAdapter())],
  ["pglite", () => Promise.resolve(pglite({ push: true }))],
];
if (url && pool) {
  adapters.push([
    "postgres",
    async () => {
      await pool.query(`drop schema if exists "${schema}" cascade`);
      return postgres({ url, schema, push: true });
    },
  ]);
}

const message = {
  channel: "email",
  subject: "Your order",
  body: textToDocument("Hi {{name}}"),
};
const times = <T>(count: number, work: (index: number) => Promise<T>) =>
  Promise.all(Array.from({ length: count }, (_, index) => work(index)));

describe.each(adapters)("at the same time on %s", (_name, connect) => {
  const start = async () => {
    const db = await connect();
    opened.push(db);
    return setup({ db });
  };

  it("runs open one incident for each person", async () => {
    const { qb, shop } = await start();
    for (const user of ["u1", "u2", "u3"]) shop.order(user, "rejected");
    const runs = await times(4, () => runSupport(qb));
    expect(runs.flatMap(({ detection }) => detection.map(({ failed }) => failed))).not.toContain(1);
    const incidents = await incidentsIn(qb);
    expect(new Set(incidents.map(({ subject }) => subject))).toEqual(
      new Set(["user:u1", "user:u2", "user:u3"]),
    );
    expect(incidents.map(({ number }) => number)).toEqual([1, 2, 3]);
    for (const { id } of incidents) expect(await typesIn(qb, id)).toEqual(["past", "opened"]);
  });

  it("runs close, and record a deadline, once", async () => {
    const { qb, shop } = await start();
    const order = shop.order("u1", "rejected");
    await runSupport(qb);
    const later = new Date(Date.now() + 90 * 60_000);
    await times(4, () => runSupport(qb, later));
    order.status = "shipped";
    await times(4, () => runSupport(qb, later));
    expect(await typesIn(qb)).toEqual(["past", "opened", "deadline_missed", "resolved"]);
  });

  it("people open one incident by hand for the same cause", async () => {
    const { qb, shop } = await start();
    shop.person("u1");
    const results = await Promise.allSettled(
      [actor, second, actor].map((who) =>
        createIncident(qb, { process: "orders", person: "u1", summary: "Called us" }, who),
      ),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { details: { reason: "already_open", number: 1 } },
    });
    await onlyIncident(qb);
  });

  it("changes of one incident are all kept", async () => {
    const { qb } = await start();
    const { id } = await createIncident(qb, { process: "orders", summary: "Called us" }, actor);
    const [, , severity] = await Promise.allSettled([
      addNote(qb, id, "one", actor),
      addNote(qb, id, "two", second),
      setSeverity(qb, id, "high", actor),
      closeIncident(qb, id, "Done", second),
    ]);
    // Closing first refuses the new severity, and nothing else.
    if (severity.status === "rejected") {
      expect(severity.reason).toMatchObject({ reason: "resolved" });
    }
    const events = await eventsIn(qb);
    const notes = events.filter(({ type }) => type === "note").map(({ body }) => body);
    expect(notes).toHaveLength(2);
    expect(notes).toEqual(expect.arrayContaining(["one", "two"]));
    expect(new Set(events.map(({ key }) => key)).size).toBe(events.length);
    expect(await onlyIncident(qb)).toMatchObject({ status: "resolved" });
  });

  it("a repeated request writes to the person once", async () => {
    const { qb, shop, outbox } = await start();
    shop.order("u1", "rejected");
    await runSupport(qb);
    const { id } = await onlyIncident(qb);
    await times(5, () => sendReply(qb, id, message, "request-1", actor));
    expect(outbox.messages).toHaveLength(1);
    expect(await actionsIn(qb)).toMatchObject([{ state: "sent" }]);
    expect((await typesIn(qb)).filter((type) => type === "sent")).toHaveLength(1);
  });

  it("a repeated group request writes to each person once", async () => {
    const { qb, shop, outbox } = await start();
    for (let index = 0; index < 7; index += 1) shop.order(`u${String(index)}`, "rejected");
    await runSupport(qb);
    const ids = (await incidentsIn(qb)).map(({ id }) => id);
    const group = { ...message, batch: "batch-001", confirmedRecipients: 7 };
    await times(3, () => sendGroupReply(qb, ids, group, actor));
    await sendGroupReply(qb, ids, group, actor);
    const addresses = outbox.messages.map(({ to }) => to[0]?.address);
    expect(addresses).toHaveLength(7);
    expect(new Set(addresses).size).toBe(7);
  });

  it("a merge and a run leave no incident in the merged cause", async () => {
    const { qb, shop } = await start();
    shop.order("u1", "rejected");
    await runSupport(qb);
    const [from, into] = await Promise.all([
      causeByCode(qb, "ORD-REJECTED"),
      causeByCode(qb, "ORD-UNFINISHED"),
    ]);
    shop.order("u2", "rejected");
    await Promise.all([mergeCauses(qb, from.id, into.id, actor), runSupport(qb)]);
    await runSupport(qb);
    const incidents = await incidentsIn(qb);
    expect(incidents).toHaveLength(2);
    expect(incidents.map(({ cause }) => cause)).toEqual([into.id, into.id]);
  });
});
