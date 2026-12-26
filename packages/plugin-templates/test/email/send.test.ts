import { createQuickben, defineConfig, memoryEmail } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { saveDraft, sendEmailTemplate, templates } from "../../src";
import { databases } from "../databases";
import { system } from "../fixtures";

import { brand, email, invitation, values } from "./fixtures";

import type { TemplatesOptions } from "../../src";
import type { DatabaseAdapter, EmailAdapter } from "@quickben/core";

const limit = { max: 3, hours: 24 };
const start = (
  db: DatabaseAdapter,
  adapter?: EmailAdapter,
  emails?: Partial<NonNullable<TemplatesOptions["emails"]>>,
) =>
  createQuickben(
    defineConfig({
      db,
      collections: [],
      ...(adapter && { email: adapter }),
      plugins: [templates({ emails: { brand, kinds: [invitation], limit, ...emails } })],
    }),
  );

const opened = databases("templates_send");
const to = "Grace@example.com";

afterEach(() => {
  vi.useRealTimers();
});

describe.each(opened)("the emails sent with %s", (_name, open) => {
  it("reach one address only a few times, also when asked at once", async () => {
    const outbox = memoryEmail({ from: "Acme <a@example.com>" });
    const qb = await start(await open(), outbox);
    const send = (address = to) => sendEmailTemplate(qb, "invitation", { to: address, values });
    const results = await Promise.all(Array.from({ length: 8 }, () => send()));
    expect(results.filter(({ status }) => status === "sent")).toHaveLength(3);
    expect(results.filter(({ status }) => status === "limited")).toHaveLength(5);
    expect(outbox.messages).toHaveLength(3);
    expect(outbox.messages[0]).toMatchObject({ subject: "Join Navy" });
    expect((await send(" grace@EXAMPLE.com ")).status).toBe("limited");
    expect((await send("ada@example.com")).status).toBe("sent");

    const { docs } = await qb.find("email-recipients", {}, system);
    expect(JSON.stringify(docs)).not.toMatch(/grace/i);
    await expect(qb.find("email-recipients", {}, { user: { id: "u" } })).rejects.toThrow();

    vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000, toFake: ["Date"] });
    expect((await send()).status).toBe("sent");
  });
});

describe("an email with its own footer and limit", () => {
  it("is not counted, and leaves the footer of the others", async () => {
    const outbox = memoryEmail({ from: "Acme <a@example.com>" });
    const code = {
      ...invitation,
      kind: "code",
      footer: "You asked for it.",
      limit: false,
    } as const;
    const db = memoryAdapter();
    const qb = await start(db, outbox, { kinds: [invitation, code], limit: { max: 1, hours: 24 } });
    const send = (kind: string) => sendEmailTemplate(qb, kind, { to, values });
    for (const kind of ["code", "code", "invitation", "code"]) {
      expect((await send(kind)).status).toBe("sent");
    }
    expect((await send("invitation")).status).toBe("limited");
    const footers = outbox.messages.map(({ text = "" }) => text.split("\n").at(-1));
    expect(footers).toEqual([
      "You asked for it.",
      "You asked for it.",
      brand.name,
      "You asked for it.",
    ]);
  });
});

describe("an email that does not go out", () => {
  it("does not count, and says why", async () => {
    const failed = { status: "failed", provider: "x", detail: "Down", retryable: true } as const;
    const send = vi.fn<EmailAdapter["send"]>(() => Promise.resolve(failed));
    const qb = await start(memoryAdapter(), { name: "x", send });
    for (let time = 0; time < 5; time += 1) {
      const result = await sendEmailTemplate(qb, "invitation", { to, values });
      expect(result).toMatchObject({ ...failed, email: { subject: "Join Navy" } });
    }
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("without an adapter in the config", async () => {
    const qb = await start(memoryAdapter());
    const result = await sendEmailTemplate(qb, "invitation", { to, values });
    expect(result.status).toBe("not_configured");
  });

  it("when a value is missing", async () => {
    const outbox = memoryEmail({ from: "a@example.com" });
    const qb = await start(memoryAdapter(), outbox);
    const write = sendEmailTemplate(qb, "invitation", { to, values: { ...values, link: "" } });
    await expect(write).rejects.toThrow();
    expect(outbox.messages).toHaveLength(0);
  });
});

describe("the limit", () => {
  it("is optional", async () => {
    const outbox = memoryEmail({ from: "a@example.com" });
    const qb = await start(memoryAdapter(), outbox, { limit: undefined });
    await saveDraft(qb, "invitation", email("Draft"), system);
    for (let time = 0; time < 5; time += 1) {
      await sendEmailTemplate(qb, "invitation", { to, values });
    }
    expect(outbox.messages).toHaveLength(5);
    expect(qb.config.collections.map(({ slug }) => slug)).not.toContain("email-recipients");
  });

  it("needs numbers", () => {
    const options = { brand, kinds: [invitation] };
    expect(() => templates({ emails: { ...options, limit: { max: 0, hours: 1 } } })).toThrow("max");
  });
});
