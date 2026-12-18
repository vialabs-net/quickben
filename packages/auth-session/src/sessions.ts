import { NotFoundError, ValidationError } from "@quickben/core";

import { readCookie, serializeCookie } from "./cookie";
import { isToken, randomToken, sha256 } from "./crypto";
import { getSettings, SESSIONS, system } from "./options";

import type { SessionSettings } from "./options";
import type { DocumentData, Quickben, QuickbenUser } from "@quickben/core";

/** A session as the helpers return it. The token and its hash are never included. */
export interface SessionRecord {
  id: string;
  userId: string;
  user: QuickbenUser;
  provider: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  ip: string | null;
  userAgent: string | null;
  revokedAt: string | null;
}

/** Input of {@link createSession}. */
export interface CreateSessionInput {
  /** The user the app verified. Stored as is and returned by `sessionAuth`. */
  user: QuickbenUser;
  /** How the user signed in, for example `legacy` or `oidc`. */
  provider: string;
  ip?: string | null;
  userAgent?: string | null;
}

/** Result of {@link createSession}. */
export interface CreatedSession {
  /** The token. Send it only in the cookie. */
  token: string;
  /** A `Set-Cookie` value with the token. */
  cookie: string;
  session: SessionRecord;
}

/** Which session to revoke: the one of a request's cookie, a token, or an id. */
export type SessionTarget = Request | { token: string } | { id: string };

function toRecord(doc: DocumentData): SessionRecord {
  return {
    id: doc.id as string,
    userId: doc.userId as string,
    user: doc.user as QuickbenUser,
    provider: doc.provider as string,
    createdAt: doc.createdAt as string,
    lastSeenAt: doc.lastSeenAt as string,
    idleExpiresAt: doc.idleExpiresAt as string,
    absoluteExpiresAt: doc.absoluteExpiresAt as string,
    ip: (doc.ip as string | null) ?? null,
    userAgent: (doc.userAgent as string | null) ?? null,
    revokedAt: (doc.revokedAt as string | null) ?? null,
  };
}

function checkUser(user: QuickbenUser): void {
  if (typeof user.id !== "string" || user.id === "") {
    throw new ValidationError([{ path: "user.id", message: "Required" }]);
  }
}

function isLive(doc: DocumentData, now: number): boolean {
  return (
    doc.revokedAt === null &&
    now < Date.parse(doc.idleExpiresAt as string) &&
    now < Date.parse(doc.absoluteExpiresAt as string)
  );
}

/**
 * Create a session for a user the app already verified. Each call makes a new token, so call
 * it after every sign-in (never reuse a token from before the sign-in).
 */
export async function createSession(
  qb: Quickben,
  input: CreateSessionInput,
): Promise<CreatedSession> {
  checkUser(input.user);
  if (input.provider.trim() === "") {
    throw new ValidationError([{ path: "provider", message: "Required" }]);
  }
  const settings = getSettings(qb);
  const now = settings.now();
  const token = randomToken();
  const absolute = new Date(now.getTime() + settings.absoluteMs);
  const doc = await qb.create(
    SESSIONS,
    {
      tokenHash: await sha256(token),
      userId: input.user.id,
      user: input.user,
      provider: input.provider,
      lastSeenAt: now,
      idleExpiresAt: new Date(now.getTime() + settings.idleMs),
      absoluteExpiresAt: absolute,
      ip: input.ip?.slice(0, 100) ?? null,
      userAgent: input.userAgent?.slice(0, 500) ?? null,
      createdAt: now,
      updatedAt: now,
    },
    { ...system, preserveTimestamps: true },
  );
  return {
    token,
    cookie: sessionCookie(qb, token),
    session: toRecord(doc),
  };
}

/** A `Set-Cookie` value for a token returned by {@link createSession}. */
export function sessionCookie(qb: Quickben, token: string): string {
  if (!isToken(token)) throw new ValidationError([{ path: "token", message: "Invalid token" }]);
  const settings = getSettings(qb);
  return serializeCookie(settings.cookieName, token, settings.cookie, settings.absoluteMs / 1000);
}

async function findByToken(qb: Quickben, token: string): Promise<DocumentData | null> {
  const { docs } = await qb.find(
    SESSIONS,
    { where: { tokenHash: { eq: await sha256(token) } }, limit: 1 },
    system,
  );
  return docs[0] ?? null;
}

function tokenOf(settings: SessionSettings, source: Request | string): string | undefined {
  const token = typeof source === "string" ? source : readCookie(source, settings.cookieName);
  return isToken(token) ? token : undefined;
}

/** Options of {@link getSession}. */
export interface GetSessionOptions {
  /** Extend the idle expiry (at most one write per `touchIntervalSeconds`). Default `true`. */
  touch?: boolean;
}

/**
 * The live session of a request's cookie (or of a token), or `null` when it is missing,
 * unknown, expired or revoked. `sessionAuth` uses it.
 */
export async function getSession(
  qb: Quickben,
  source: Request | string,
  options: GetSessionOptions = {},
): Promise<SessionRecord | null> {
  const settings = getSettings(qb);
  const token = tokenOf(settings, source);
  if (!token) return null;
  const doc = await findByToken(qb, token);
  const now = settings.now().getTime();
  if (!doc || !isLive(doc, now)) return null;
  if (options.touch === false || now - Date.parse(doc.lastSeenAt as string) < settings.touchMs) {
    return toRecord(doc);
  }
  const absolute = Date.parse(doc.absoluteExpiresAt as string);
  try {
    const updated = await qb.update(
      SESSIONS,
      doc.id as string,
      {
        lastSeenAt: new Date(now),
        idleExpiresAt: new Date(Math.min(now + settings.idleMs, absolute)),
      },
      system,
    );
    return isLive(updated, now) ? toRecord(updated) : null;
  } catch (error) {
    // Deleted by another request between the read and the write.
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** Replace the user snapshot of every live session of `user.id`. Returns how many changed. */
export async function updateSessionUser(qb: Quickben, user: QuickbenUser): Promise<number> {
  checkUser(user);
  return updateLiveSessions(qb, user.id, { user });
}

async function liveSessions(qb: Quickben, userId: string, sort = "id"): Promise<DocumentData[]> {
  const now = getSettings(qb).now();
  const found: DocumentData[] = [];
  let cursor: string | undefined;
  do {
    const page = await qb.find(
      SESSIONS,
      {
        where: {
          userId: { eq: userId },
          revokedAt: { exists: false },
          idleExpiresAt: { gt: now },
          absoluteExpiresAt: { gt: now },
        },
        sort,
        limit: 100,
        ...(cursor ? { cursor } : {}),
      },
      system,
    );
    found.push(...page.docs);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

/** The live sessions of a user, most recently used first. */
export async function listUserSessions(qb: Quickben, userId: string): Promise<SessionRecord[]> {
  return (await liveSessions(qb, userId, "-lastSeenAt")).map((doc) => toRecord(doc));
}

/** Revoke one live session. Returns `false` when it has already ended or is missing. */
export async function revokeSession(qb: Quickben, target: SessionTarget): Promise<boolean> {
  const settings = getSettings(qb);
  let doc: DocumentData | null;
  if ("id" in target) {
    const { docs } = await qb.find(
      SESSIONS,
      { where: { id: { eq: target.id } }, limit: 1 },
      system,
    );
    doc = docs[0] ?? null;
  } else {
    const token = tokenOf(settings, "token" in target ? target.token : target);
    doc = token ? await findByToken(qb, token) : null;
  }
  if (!doc || !isLive(doc, settings.now().getTime())) return false;
  try {
    await qb.update(SESSIONS, doc.id as string, { revokedAt: settings.now() }, system);
    return true;
  } catch (error) {
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

/** Options of {@link revokeUserSessions}. */
export interface RevokeUserSessionsOptions {
  /** Keep this session, for example the current one. */
  exceptId?: string;
}

/** Revoke every live session of a user. Returns how many were revoked. */
export async function revokeUserSessions(
  qb: Quickben,
  userId: string,
  options: RevokeUserSessionsOptions = {},
): Promise<number> {
  const now = getSettings(qb).now();
  return updateLiveSessions(qb, userId, { revokedAt: now }, options.exceptId);
}

async function updateLiveSessions(
  qb: Quickben,
  userId: string,
  data: Record<string, unknown>,
  exceptId?: string,
): Promise<number> {
  const sessions = await liveSessions(qb, userId);
  let changed = 0;
  for (const session of sessions) {
    if (session.id === exceptId) continue;
    try {
      await qb.update(SESSIONS, session.id as string, data, system);
      changed++;
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
  return changed;
}

/** A `Set-Cookie` value that deletes the session cookie. Pass `qb` when you renamed it. */
export function clearSessionCookie(qb?: Quickben): string {
  const settings = qb ? getSettings(qb) : undefined;
  return serializeCookie(settings?.cookieName ?? "qb_session", "", settings?.cookie ?? {}, 0);
}

/** Delete sessions that ended (expired or revoked). Returns how many were deleted. */
export async function deleteExpiredSessions(qb: Quickben): Promise<number> {
  const now = getSettings(qb).now();
  let deleted = 0;
  for (;;) {
    const { docs } = await qb.find(
      SESSIONS,
      {
        where: {
          or: [
            { revokedAt: { exists: true } },
            { idleExpiresAt: { lte: now } },
            { absoluteExpiresAt: { lte: now } },
          ],
        },
        limit: 100,
        select: ["id"],
      },
      system,
    );
    for (const doc of docs) {
      try {
        await qb.delete(SESSIONS, doc.id, system);
        deleted++;
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
    }
    if (docs.length < 100) return deleted;
  }
}
