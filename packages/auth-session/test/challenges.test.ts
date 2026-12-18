import { ValidationError } from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { describe, expect, it } from "vitest";

import {
  CHALLENGE_ATTEMPTS,
  CHALLENGES,
  clearChallengeCookie,
  consumeChallenge,
  createChallenge,
  deleteExpiredChallenges,
  readChallenge,
  recordChallengeFailure,
  reserveChallengeAttempt,
} from "../src";
import { sha256 } from "../src/crypto";

import { adapters, cookiePair, request, setup } from "./setup";

const system = { user: null, overrideAccess: true };

describe.each(adapters)("challenges on %s", (_name, db) => {
  it("keeps the app's data and stores only the hash of the id", async () => {
    const { qb } = await setup(db);
    const created = await createChallenge(qb, {
      subject: "u1",
      data: { enroll: true, secret: "JBSWY3DPEHPK3PXP" },
    });
    expect(created.id).toMatch(/^[\w-]{43}$/);
    expect(created.expiresAt).toBe("2026-01-01T00:05:00.000Z");
    const challenge = await readChallenge<{ enroll: boolean }>(
      qb,
      request(cookiePair(created.cookie)),
    );
    expect(challenge).toEqual({
      subject: "u1",
      data: { enroll: true, secret: "JBSWY3DPEHPK3PXP" },
      expiresAt: "2026-01-01T00:05:00.000Z",
      attempts: 0,
      remaining: 5,
    });
    const { docs } = await qb.find(CHALLENGES, {}, system);
    expect(docs[0]?.idHash).toBe(await sha256(created.id));
    expect(JSON.stringify(docs)).not.toContain(created.id);
  });

  it("expires after the ttl", async () => {
    const { qb, time } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1", ttlSeconds: 60 });
    time.advance(59);
    expect(await readChallenge(qb, id)).not.toBeNull();
    time.advance(1);
    expect(await readChallenge(qb, id)).toBeNull();
    expect(await qb.count(CHALLENGES, {}, system)).toBe(0);
    expect(await consumeChallenge(qb, id)).toBeNull();
    expect(await recordChallengeFailure(qb, id)).toBeNull();
  });

  it("deletes the challenge at the attempt limit", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1" });
    for (const remaining of [4, 3, 2, 1]) {
      expect(await recordChallengeFailure(qb, id)).toEqual({ remaining });
    }
    expect((await readChallenge(qb, id))?.attempts).toBe(4);
    expect(await recordChallengeFailure(qb, id)).toEqual({ remaining: 0 });
    expect(await readChallenge(qb, id)).toBeNull();
    expect(await recordChallengeFailure(qb, id)).toBeNull();
  });

  it("counts at most maxAttempts parallel reservations", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1", data: "d" });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => reserveChallengeAttempt<string>(qb, id)),
    );
    const granted = results.filter((r) => r !== null);
    expect(granted.map((r) => r.attempts).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(granted[0]?.data).toBe("d");
    expect(await reserveChallengeAttempt(qb, id)).toBeNull();
    expect(await consumeChallenge(qb, id)).toMatchObject({ attempts: 5, remaining: 0 });
    expect(await qb.count(CHALLENGE_ATTEMPTS, {}, system)).toBe(0);
  });

  it("counts reserved attempts and frees them on consume", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1", maxAttempts: 3 });
    expect(await reserveChallengeAttempt(qb, id)).toMatchObject({ attempts: 1, remaining: 2 });
    expect(await recordChallengeFailure(qb, id)).toEqual({ remaining: 1 });
    expect(await consumeChallenge(qb, id)).toMatchObject({ attempts: 2, remaining: 1 });
    expect(await qb.count(CHALLENGE_ATTEMPTS, {}, system)).toBe(0);
  });

  it("is consumed once", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1", data: 7, maxAttempts: 2 });
    expect(await consumeChallenge<number>(qb, id)).toMatchObject({ subject: "u1", data: 7 });
    expect(await consumeChallenge(qb, id)).toBeNull();
  });

  it("grants only one consumption across concurrent calls", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1" });
    const outcomes = await Promise.all([consumeChallenge(qb, id), consumeChallenge(qb, id)]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
  });

  it("clears all attempt records when the challenge ends", async () => {
    const { qb } = await setup(db);
    const { id } = await createChallenge(qb, { subject: "u1", maxAttempts: 101 });
    for (let attempt = 0; attempt < 101; attempt++) await reserveChallengeAttempt(qb, id);
    expect(await qb.count(CHALLENGE_ATTEMPTS, {}, system)).toBe(101);
    await consumeChallenge(qb, id);
    expect(await qb.count(CHALLENGE_ATTEMPTS, {}, system)).toBe(0);
  });

  it("deletes expired challenges", async () => {
    const { qb, time } = await setup(db);
    await createChallenge(qb, { subject: "u1", ttlSeconds: 60 });
    await createChallenge(qb, { subject: "u2", ttlSeconds: 600 });
    time.advance(120);
    expect(await deleteExpiredChallenges(qb)).toBe(1);
    expect(await qb.count(CHALLENGES, {}, system)).toBe(1);
  });
});

describe("challenge input", () => {
  it("rejects bad values and unknown ids", async () => {
    const { qb } = await setup(() => memoryAdapter());
    await expect(createChallenge(qb, { subject: "" })).rejects.toBeInstanceOf(ValidationError);
    await expect(createChallenge(qb, { subject: "u", ttlSeconds: 0 })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(createChallenge(qb, { subject: "u", maxAttempts: 1.5 })).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await readChallenge(qb, request())).toBeNull();
    expect(await readChallenge(qb, "short")).toBeNull();
    expect(await readChallenge(qb, "a".repeat(43))).toBeNull();
  });

  it("has a short-lived cookie and a clear cookie", async () => {
    const { qb } = await setup(() => memoryAdapter(), { cookie: { secure: false } });
    const { id, cookie } = await createChallenge(qb, { subject: "u1", ttlSeconds: 120 });
    expect(cookie).toBe(`qb_challenge=${id}; Path=/; Max-Age=120; HttpOnly; SameSite=Lax`);
    expect(clearChallengeCookie(qb)).toBe(
      "qb_challenge=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    );
    expect(clearChallengeCookie()).toMatch(/^qb_challenge=; Path=\/; Max-Age=0; HttpOnly/);
  });
});
