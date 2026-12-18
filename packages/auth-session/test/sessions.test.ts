import { createHash } from "node:crypto";

import {
  chainAuth,
  ConfigError,
  createQuickben,
  defineConfig,
  ValidationError,
} from "@quickben/core";
import { memoryAdapter } from "@quickben/db-memory";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CHALLENGE_ATTEMPTS,
  CHALLENGES,
  clearSessionCookie,
  createChallenge,
  createSession,
  deleteExpiredSessions,
  getSession,
  listUserSessions,
  reserveChallengeAttempt,
  revokeSession,
  revokeUserSessions,
  SESSIONS,
  sessionAuth,
  sessionCookie,
  sessionPlugin,
  TOTP_STEPS,
  updateSessionUser,
} from "../src";

import { adapters, cookiePair, request, setup } from "./setup";

import type { Quickben } from "@quickben/core";

const ada = { id: "u1", email: "ada@example.com", roles: ["customer"], customerCode: "C-17" };
const system = { user: null, overrideAccess: true };

async function stored(qb: Quickben) {
  return (await qb.find(SESSIONS, { limit: 100 }, system)).docs;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(adapters)("sessions on %s", (_name, db) => {
  it("returns the user snapshot, extra fields included", async () => {
    const { qb, auth } = await setup(db);
    const { cookie, session } = await createSession(qb, { user: ada, provider: "legacy" });
    expect(session.provider).toBe("legacy");
    expect(await auth.getUser(request(cookiePair(cookie)))).toEqual(ada);
    expect(await auth.getUser(request())).toBeNull();
    expect(await auth.getUser(request("qb_session=not-a-token"))).toBeNull();
    expect(await auth.getUser(request(`qb_session=${"a".repeat(43)}`))).toBeNull();
  });

  it("stores only the SHA-256 of the token", async () => {
    const { qb } = await setup(db);
    const { token } = await createSession(qb, {
      user: ada,
      provider: "legacy",
      ip: "127.0.0.1",
      userAgent: "Vitest",
    });
    const [doc] = await stored(qb);
    expect(doc?.tokenHash).toBe(createHash("sha256").update(token).digest("base64url"));
    expect(JSON.stringify(doc)).not.toContain(token);
    expect(doc).toMatchObject({ userId: "u1", ip: "127.0.0.1", userAgent: "Vitest" });
  });

  it("makes a new token on each login", async () => {
    const { qb } = await setup(db);
    const a = await createSession(qb, { user: ada, provider: "legacy" });
    const b = await createSession(qb, { user: ada, provider: "legacy" });
    expect(a.token).not.toBe(b.token);
    expect(a.token).toMatch(/^[\w-]{43}$/);
    expect(a.session.id).not.toBe(b.session.id);
  });

  it("ends a session after 15 minutes without use", async () => {
    const { qb, auth, time } = await setup(db);
    const { cookie, token } = await createSession(qb, { user: ada, provider: "legacy" });
    time.advance(14 * 60);
    expect((await getSession(qb, token, { touch: false }))?.user).toEqual(ada);
    time.advance(2 * 60);
    expect(await auth.getUser(request(cookiePair(cookie)))).toBeNull();
  });

  it("ends a session 12 hours after sign-in, even when used", async () => {
    const { qb, auth, time } = await setup(db);
    const { cookie, session } = await createSession(qb, { user: ada, provider: "oidc" });
    for (let minutes = 1; minutes < 12 * 60; minutes++) {
      time.advance(60);
      expect(await auth.getUser(request(cookiePair(cookie)))).toEqual(ada);
    }
    const [doc] = await stored(qb);
    expect(doc?.idleExpiresAt).toBe(session.absoluteExpiresAt);
    time.advance(60);
    expect(await auth.getUser(request(cookiePair(cookie)))).toBeNull();
  });

  it("writes the sliding expiry at most once per minute", async () => {
    const { qb, time } = await setup(db);
    const update = vi.spyOn(qb, "update");
    const { token, session } = await createSession(qb, { user: ada, provider: "legacy" });
    time.advance(30);
    expect((await getSession(qb, token))?.lastSeenAt).toBe(session.lastSeenAt);
    time.advance(29);
    await getSession(qb, token);
    expect(update).not.toHaveBeenCalled();
    expect((await stored(qb))[0]?.lastSeenAt).toBe(session.lastSeenAt);
    time.advance(2);
    const touched = await getSession(qb, token);
    expect(update).toHaveBeenCalledTimes(1);
    expect(touched?.lastSeenAt).toBe("2026-01-01T00:01:01.000Z");
    expect(touched?.idleExpiresAt).toBe("2026-01-01T00:16:01.000Z");
    expect((await stored(qb))[0]?.lastSeenAt).toBe(touched?.lastSeenAt);
    time.advance(120);
    expect((await getSession(qb, token, { touch: false }))?.lastSeenAt).toBe(
      "2026-01-01T00:01:01.000Z",
    );
  });

  it("revokes one session by request, token or id", async () => {
    const { qb, auth } = await setup(db);
    const a = await createSession(qb, { user: ada, provider: "legacy" });
    const b = await createSession(qb, { user: ada, provider: "legacy" });
    const c = await createSession(qb, { user: ada, provider: "legacy" });
    expect(await revokeSession(qb, request(cookiePair(a.cookie)))).toBe(true);
    expect(await revokeSession(qb, { token: b.token })).toBe(true);
    expect(await revokeSession(qb, { id: c.session.id })).toBe(true);
    expect(await revokeSession(qb, { id: c.session.id })).toBe(false);
    expect(await revokeSession(qb, { id: "missing" })).toBe(false);
    expect(await revokeSession(qb, request())).toBe(false);
    for (const s of [a, b, c]) expect(await auth.getUser(request(cookiePair(s.cookie)))).toBeNull();
  });

  it("revokes every session of a user, except one when asked", async () => {
    const { qb, auth } = await setup(db);
    const a = await createSession(qb, { user: ada, provider: "legacy" });
    const b = await createSession(qb, { user: ada, provider: "oidc" });
    const c = await createSession(qb, { user: ada, provider: "oidc" });
    const other = await createSession(qb, { user: { id: "u2" }, provider: "legacy" });
    expect(await revokeUserSessions(qb, "u1", { exceptId: c.session.id })).toBe(2);
    expect(await auth.getUser(request(cookiePair(a.cookie)))).toBeNull();
    expect(await auth.getUser(request(cookiePair(b.cookie)))).toBeNull();
    expect(await auth.getUser(request(cookiePair(c.cookie)))).toEqual(ada);
    expect(await auth.getUser(request(cookiePair(other.cookie)))).toEqual({ id: "u2" });
    expect(await revokeUserSessions(qb, "u1")).toBe(1);
    expect(await auth.getUser(request(cookiePair(c.cookie)))).toBeNull();
  });

  it("lists live sessions without the token hash", async () => {
    const { qb, time } = await setup(db);
    const a = await createSession(qb, { user: ada, provider: "legacy" });
    time.advance(60);
    const b = await createSession(qb, { user: ada, provider: "oidc" });
    await createSession(qb, { user: { id: "u2" }, provider: "legacy" });
    const list = await listUserSessions(qb, "u1");
    expect(list.map((s) => s.id)).toEqual([b.session.id, a.session.id]);
    expect(list[0]).not.toHaveProperty("tokenHash");
    await revokeSession(qb, { id: a.session.id });
    expect(await listUserSessions(qb, "u1")).toHaveLength(1);
    time.advance(16 * 60);
    expect(await listUserSessions(qb, "u1")).toEqual([]);
  });

  it("updates the user snapshot of live sessions", async () => {
    const { qb, auth } = await setup(db);
    const { cookie } = await createSession(qb, { user: ada, provider: "legacy" });
    const changed = { ...ada, roles: ["customer", "admin"] };
    expect(await updateSessionUser(qb, changed)).toBe(1);
    expect(await auth.getUser(request(cookiePair(cookie)))).toEqual(changed);
    await expect(updateSessionUser(qb, { id: "" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("deletes ended sessions", async () => {
    const { qb, time } = await setup(db);
    const a = await createSession(qb, { user: ada, provider: "legacy" });
    await createSession(qb, { user: ada, provider: "legacy" });
    await revokeSession(qb, { id: a.session.id });
    expect(await deleteExpiredSessions(qb)).toBe(1);
    time.advance(16 * 60);
    await createSession(qb, { user: ada, provider: "legacy" });
    expect(await deleteExpiredSessions(qb)).toBe(1);
    expect(await stored(qb)).toHaveLength(1);
  });

  it("never accepts a challenge id as a session", async () => {
    const { qb, auth } = await setup(db);
    const challenge = await createChallenge(qb, { subject: "u1" });
    expect(await auth.getUser(request(`qb_session=${challenge.id}`))).toBeNull();
    expect(await auth.getUser(request(cookiePair(challenge.cookie)))).toBeNull();
  });

  it("keeps authentication collections private", async () => {
    const { qb } = await setup(db);
    const api: Quickben = qb;
    await createSession(qb, { user: ada, provider: "legacy" });
    const { id } = await createChallenge(qb, { subject: ada.id });
    await reserveChallengeAttempt(qb, id);
    await api.create(TOTP_STEPS, { key: ada.id, step: 1, keyStep: `${ada.id}:1` }, system);
    for (const slug of [SESSIONS, CHALLENGES, CHALLENGE_ATTEMPTS, TOTP_STEPS]) {
      const {
        docs: [doc],
      } = await api.find(slug, { limit: 1 }, system);
      if (!doc) throw new Error(`Missing fixture for ${slug}`);
      for (const user of [null, ada]) {
        const ctx = { user };
        const code = user ? "FORBIDDEN" : "UNAUTHORIZED";
        await expect(api.find(slug, {}, ctx)).rejects.toMatchObject({ code });
        await expect(api.create(slug, {}, ctx)).rejects.toMatchObject({ code });
        await expect(api.update(slug, doc.id, {}, ctx)).rejects.toMatchObject({ code });
        await expect(api.delete(slug, doc.id, ctx)).rejects.toMatchObject({ code });
      }
    }
  });
});

describe("session cookie", () => {
  it("is Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { qb } = await setup(() => memoryAdapter());
    const { cookie, token } = await createSession(qb, { user: ada, provider: "legacy" });
    expect(cookie).toBe(
      `qb_session=${token}; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax; Secure`,
    );
    expect(clearSessionCookie()).toBe(
      "qb_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
    );
  });

  it("is not Secure in development unless forced", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { qb } = await setup(() => memoryAdapter());
    const { cookie, token } = await createSession(qb, { user: ada, provider: "legacy" });
    expect(cookie).toBe(`qb_session=${token}; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax`);

    const forced = await setup(() => memoryAdapter(), {
      cookie: { secure: true, name: "portal", domain: "example.com", sameSite: "strict" },
    });
    const created = await createSession(forced.qb, { user: ada, provider: "legacy" });
    expect(sessionCookie(forced.qb, created.token)).toBe(created.cookie);
    expect(created.cookie).toBe(
      `portal=${created.token}; Path=/; Max-Age=43200; HttpOnly; SameSite=Strict; Domain=example.com; Secure`,
    );
    expect(await forced.auth.getUser(request(cookiePair(created.cookie)))).toEqual(ada);
    expect(clearSessionCookie(forced.qb)).toBe(
      "portal=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Domain=example.com; Secure",
    );
  });

  it("is described as an OpenAPI security scheme", async () => {
    const { auth } = await setup(() => memoryAdapter());
    expect(auth.securitySchemes).toEqual({
      session: { type: "apiKey", in: "cookie", name: "qb_session", description: "Session cookie." },
    });
  });
});

describe("configuration", () => {
  it("initializes sessions on the first auth request", async () => {
    const plugin = sessionPlugin();
    const auth = chainAuth(sessionAuth({ plugin }));
    const config = defineConfig({ db: memoryAdapter(), collections: [], plugins: [plugin], auth });
    await expect(auth.getUser(request(), config)).resolves.toBeNull();
  });

  it("keeps the plugin bound to the first config", async () => {
    const plugin = sessionPlugin();
    const input = { collections: [], plugins: [plugin], auth: sessionAuth({ plugin }) };
    await createQuickben(defineConfig({ ...input, db: memoryAdapter() }));
    await expect(createQuickben(defineConfig({ ...input, db: memoryAdapter() }))).rejects.toThrow(
      ConfigError,
    );
  });

  it("rejects bad options", () => {
    expect(() => sessionPlugin({ idleTimeoutSeconds: 0 })).toThrow(ConfigError);
    expect(() => sessionPlugin({ idleTimeoutSeconds: 100, absoluteTimeoutSeconds: 50 })).toThrow(
      ConfigError,
    );
    expect(() => sessionPlugin({ idleTimeoutSeconds: 60, touchIntervalSeconds: 60 })).toThrow(
      ConfigError,
    );
    expect(() => sessionPlugin({ idleTimeoutSeconds: 30 })).not.toThrow();
    expect(() => sessionPlugin({ cookie: { name: "a b" } })).toThrow(ConfigError);
    expect(() => sessionPlugin({ cookie: { name: "x", challengeName: "x" } })).toThrow(ConfigError);
  });

  it("needs the plugin in the config", async () => {
    const qb = await createQuickben(defineConfig({ db: memoryAdapter(), collections: [] }));
    await expect(createSession(qb, { user: ada, provider: "legacy" })).rejects.toBeInstanceOf(
      ConfigError,
    );
    const auth = sessionAuth({ plugin: sessionPlugin() });
    await expect(auth.getUser(request())).rejects.toBeInstanceOf(ConfigError);
  });

  it("rejects a session without user id or provider", async () => {
    const { qb } = await setup(() => memoryAdapter());
    await expect(createSession(qb, { user: { id: "" }, provider: "x" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(createSession(qb, { user: ada, provider: " " })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});
