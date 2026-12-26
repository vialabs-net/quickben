import { ConfigError, createQuickben, defineConfig, ValidationError } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { describe, expect, it, vi } from "vitest";

import { CODES, codesPlugin, confirmCode, maskEmail, readCode, sendCode } from "../src";

import { adapters, clock } from "./setup";

import type { CodesPluginOptions } from "../src";
import type { DatabaseAdapter } from "@quickben/core";

const system = { user: null, overrideAccess: true };
const secret = "a secret for the tests";
const owner = { purpose: "verify-email", subject: "u1" };
const to = "ada@example.com";

async function setup(
  db: () => DatabaseAdapter | Promise<DatabaseAdapter>,
  options: Partial<CodesPluginOptions> = {},
) {
  const time = clock();
  const plugins = [codesPlugin({ secret, now: time.now, ...options })];
  const qb = await createQuickben(defineConfig({ db: await db(), collections: [], plugins }));
  const outbox: string[] = [];
  const deliver = (code: string) => {
    outbox.push(code);
    return Promise.resolve(true);
  };
  const send = (input: { subject?: string; to?: string; deliver?: typeof deliver } = {}) =>
    sendCode(qb, { ...owner, to, deliver, ...input });
  const confirm = (code: string, input: { subject?: string; to?: string } = {}) =>
    confirmCode(qb, { ...owner, code, ...input });
  return { qb, time, outbox, send, confirm };
}

/** A code that is not `code`. */
const wrong = (code = "") => (code.startsWith("0") ? "1" : "0") + code.slice(1);

describe.each(adapters)("one-time codes on %s", (name, db) => {
  it("sends a code that works once and stores only hashes", async () => {
    const { qb, outbox, send, confirm } = await setup(db);
    expect(await send()).toEqual({
      status: "sent",
      expiresIn: 600,
      resendIn: 60,
      remaining: 5,
    });
    const [code = ""] = outbox;
    expect(code).toMatch(/^\d{6}$/);
    const { docs } = await qb.find(CODES, {}, system);
    expect(docs).toHaveLength(2);
    expect(JSON.stringify(docs)).not.toContain(code);
    expect(JSON.stringify(docs)).not.toMatch(/ada/i);
    await expect(qb.find(CODES, {}, { user: { id: "u1" } })).rejects.toThrow();

    expect(await confirm(`${code.slice(0, 3)} ${code.slice(3)}`)).toEqual({ status: "confirmed" });
    expect(await confirm(code)).toEqual({ status: "expired" });
  });

  it("keeps the code of the last minute and replaces an older one", async () => {
    const { qb, time, outbox, send, confirm } = await setup(db);
    await send();
    time.advance(45);
    expect(await send()).toMatchObject({ status: "waiting", resendIn: 15 });
    expect(await readCode(qb, owner)).toEqual({ expiresIn: 555, resendIn: 15, remaining: 5 });
    time.advance(15);
    expect(await send()).toMatchObject({ status: "sent", resendIn: 60 });
    expect(outbox).toHaveLength(2);
    if (outbox[0] !== outbox[1]) {
      expect(await confirm(outbox[0] ?? "")).toEqual({ status: "wrong", remaining: 4 });
    }
    expect(await confirm(outbox[1] ?? "")).toEqual({ status: "confirmed" });
  });

  it("sends to another address at once, and only that code works", async () => {
    const { outbox, send, confirm } = await setup(db);
    await send();
    expect(await send({ to: "grace@example.com" })).toMatchObject({ status: "sent" });
    const code = outbox[1] ?? "";
    expect(await confirm(code, { to })).toEqual({ status: "expired" });
    expect(await confirm(code, { to: " Grace@Example.com" })).toEqual({ status: "confirmed" });
  });

  it("stops working after the time or the wrong codes", async () => {
    const { qb, time, outbox, send, confirm } = await setup(db);
    await send();
    time.advance(600);
    expect(await readCode(qb, owner)).toBeNull();
    expect(await confirm(outbox[0] ?? "")).toEqual({ status: "expired" });

    await send();
    const code = outbox[1] ?? "";
    for (const remaining of [4, 3, 2, 1, 0]) {
      expect(await confirm(wrong(code))).toEqual({ status: "wrong", remaining });
    }
    expect(await confirm(code)).toEqual({ status: "expired" });
    expect(await confirm(code, { subject: "nobody" })).toEqual({ status: "expired" });
    expect(await send()).toMatchObject({ status: "sent" });
  });

  it("limits the codes of a day by subject and by address", async () => {
    const { time, outbox, send } = await setup(db, { maxPerDay: 2 });
    await send();
    expect(await send({ subject: "u2" })).toMatchObject({ status: "sent" });
    expect(await send({ subject: "u3" })).toEqual({ status: "limited" });
    expect(await send({ to: "grace@example.com" })).toMatchObject({ status: "sent" });
    expect(await send({ to: "linus@example.com" })).toEqual({ status: "limited" });
    expect(outbox).toHaveLength(3);
    time.advance(24 * 60 * 60);
    expect(await send()).toMatchObject({ status: "sent" });
  });

  it("does not count a code that did not go out", async () => {
    const { qb, send } = await setup(db, { maxPerDay: 1 });
    expect(await send({ deliver: () => Promise.resolve(false) })).toEqual({ status: "failed" });
    await expect(send({ deliver: () => Promise.reject(new Error("no server")) })).rejects.toThrow(
      "no server",
    );
    expect(await readCode(qb, owner)).toBeNull();
    expect(await send()).toMatchObject({ status: "sent" });
  });

  it("deletes what no longer counts", async () => {
    const { qb, time, send } = await setup(db);
    await send();
    time.advance(60 * 60);
    await send({ subject: "u2", to: "grace@example.com" });
    expect(await qb.count(CODES, {}, system)).toBe(4);
    time.advance(23 * 60 * 60);
    await send({ subject: "u3", to: "linus@example.com" });
    const { docs } = await qb.find(CODES, {}, system);
    expect(docs.map(({ key }) => key)).toEqual(
      expect.arrayContaining(["verify-email:u2", "verify-email:u3"]),
    );
    expect(docs).toHaveLength(4);
  });

  it("keeps a code that lasts more than a day", async () => {
    const { time, outbox, send, confirm } = await setup(db, { ttlSeconds: 2 * 24 * 60 * 60 });
    await send();
    time.advance(25 * 60 * 60);
    await send({ subject: "u2", to: "grace@example.com" });
    expect(await confirm(outbox[0] ?? "")).toEqual({ status: "confirmed" });
  });

  // The in-memory adapter does not lock rows.
  it.runIf(name === "pglite")("keeps the limits when asked at once", async () => {
    const { outbox, send, confirm } = await setup(db);
    const sends = await Promise.all(Array.from({ length: 6 }, () => send()));
    expect(sends.filter(({ status }) => status === "waiting")).toHaveLength(5);
    expect(outbox).toHaveLength(1);
    const [code = ""] = outbox;
    const guesses = await Promise.all(Array.from({ length: 12 }, () => confirm(wrong(code))));
    expect(guesses.filter(({ status }) => status === "wrong")).toHaveLength(5);
    expect(await confirm(code)).toEqual({ status: "expired" });

    await send({ to: "grace@example.com" });
    const right = await Promise.all(Array.from({ length: 4 }, () => confirm(outbox[1] ?? "")));
    expect(right.filter(({ status }) => status === "confirmed")).toHaveLength(1);
  });
});

describe("the codes plugin", () => {
  it("checks its options", () => {
    expect(() => codesPlugin({ secret: "short" })).toThrow(ConfigError);
    expect(() => codesPlugin({ secret, digits: 3 })).toThrow(ConfigError);
    expect(() => codesPlugin({ secret, ttlSeconds: 0 })).toThrow(ConfigError);
  });

  it("asks for the plugin, a purpose and a subject", async () => {
    const without = await createQuickben(defineConfig({ db: memoryAdapter(), collections: [] }));
    await expect(readCode(without, owner)).rejects.toThrow("codesPlugin()");
    const { qb } = await setup(memoryAdapter);
    await expect(readCode(qb, { ...owner, purpose: "a:b" })).rejects.toThrow(ValidationError);
    await expect(readCode(qb, { ...owner, subject: "" })).rejects.toThrow(ValidationError);
  });

  it("uses the real clock by default and writes as many digits as asked", async () => {
    const plugins = [codesPlugin({ secret, digits: 8 })];
    const qb = await createQuickben(
      defineConfig({ db: memoryAdapter(), collections: [], plugins }),
    );
    const deliver = vi.fn(() => Promise.resolve(true));
    await sendCode(qb, { ...owner, to, deliver });
    expect(deliver).toHaveBeenCalledWith(expect.stringMatching(/^\d{8}$/));
    expect((await readCode(qb, owner))?.resendIn).toBeGreaterThan(55);
  });
});

describe("maskEmail", () => {
  it.each([
    ["ada.lovelace@gmail.com", "a•••••••@gmail.com"],
    ["ada@yahoo.co.uk", "a•••••••@yahoo.co.uk"],
    ["ada@hotmail.cl", "a•••••••@hotmail.cl"],
    ["ada@example.com", "a•••••••@e•••••••.com"],
    ["ada@gmail.example.com", "a•••••••@g•••••••.com"],
    ["a@mail.example.com", "•••••••@m•••••••.com"],
  ])("shows %s as %s", (address, masked) => {
    expect(maskEmail(address)).toBe(masked);
  });
});
