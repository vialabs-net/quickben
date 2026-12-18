import { ValidationError } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { TOTP } from "otpauth";
import { describe, expect, it } from "vitest";

import { newTotpSecret, TOTP_STEPS, totpUri, verifyTotp } from "../src";

import { adapters, setup } from "./setup";

const SECRET = "JBSWY3DPEHPK3PXP";
const START = Date.parse("2026-01-01T00:00:00.000Z");
const system = { user: null, overrideAccess: true };

/** The code of `offset` time steps from the test clock's start. */
function code(offset: number, secret = SECRET): string {
  return TOTP.generate({ secret, timestamp: START + offset * 30_000 });
}

describe.each(adapters)("verifyTotp on %s", (_name, db) => {
  it("accepts 2 steps before and 1 after, and refuses the rest", async () => {
    const { qb } = await setup(db);
    for (const offset of [-3, 2]) {
      expect(
        await verifyTotp(qb, { secret: SECRET, code: code(offset), key: `k${String(offset)}` }),
      ).toBe(false);
    }
    for (const offset of [-2, -1, 0, 1]) {
      expect(
        await verifyTotp(qb, { secret: SECRET, code: code(offset), key: `k${String(offset)}` }),
      ).toBe(true);
    }
  });

  it("accepts a custom window", async () => {
    const { qb } = await setup(db);
    const window = { before: 0, after: 0 };
    expect(await verifyTotp(qb, { secret: SECRET, code: code(-1), key: "a", window })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: code(0), key: "a", window })).toBe(true);
  });

  it("refuses a replayed or older code for the same key", async () => {
    const { qb, time } = await setup(db);
    const current = code(0);
    expect(await verifyTotp(qb, { secret: SECRET, code: current, key: "u1" })).toBe(true);
    expect(await verifyTotp(qb, { secret: SECRET, code: current, key: "u1" })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: code(-1), key: "u1" })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: current, key: "u2" })).toBe(true);
    time.advance(30);
    expect(await verifyTotp(qb, { secret: SECRET, code: current, key: "u1" })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: code(1), key: "u1" })).toBe(true);
    const steps = await qb.find(TOTP_STEPS, { where: { key: { eq: "u1" } } }, system);
    expect(steps.docs.map((d) => d.step).sort((a, b) => a - b)).toEqual([
      Math.floor(START / 30_000),
      Math.floor(START / 30_000) + 1,
    ]);
  });

  it("refuses wrong or malformed codes", async () => {
    const { qb } = await setup(db);
    const wrong = String((Number(code(0)) + 1) % 1_000_000).padStart(6, "0");
    expect(await verifyTotp(qb, { secret: SECRET, code: wrong, key: "u1" })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: "12345", key: "u1" })).toBe(false);
    expect(await verifyTotp(qb, { secret: SECRET, code: "abcdef", key: "u1" })).toBe(false);
    const spaced = `${code(0).slice(0, 3)} ${code(0).slice(3)}`;
    expect(await verifyTotp(qb, { secret: "jbsw y3dp ehpk 3pxp", code: spaced, key: "u1" })).toBe(
      true,
    );
  });

  it("accepts only one verification of a time step across concurrent calls", async () => {
    const { qb } = await setup(db);
    const input = { secret: SECRET, code: code(0), key: "u1" };
    const results = await Promise.all([verifyTotp(qb, input), verifyTotp(qb, input)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe("TOTP helpers", () => {
  it("makes base32 secrets of 20 bytes", () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(newTotpSecret()).not.toBe(secret);
  });

  it("builds an otpauth URI", () => {
    expect(totpUri({ issuer: "TotalCheck", account: "ada@example.com", secret: SECRET })).toBe(
      "otpauth://totp/TotalCheck:ada%40example.com?issuer=TotalCheck&secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30",
    );
  });

  it("rejects bad input", async () => {
    const { qb } = await setup(() => memoryAdapter());
    await expect(
      verifyTotp(qb, { secret: "not base32!", code: "123456", key: "u" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      verifyTotp(qb, { secret: SECRET, code: "123456", key: "" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      verifyTotp(qb, { secret: SECRET, code: "123456", key: "u", window: { before: -1 } }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(() => totpUri({ issuer: "x", account: "y", secret: "1" })).toThrow(ValidationError);
  });
});
