import { NotFoundError, ValidationError } from "@quickben/core";

import { readCookie, serializeCookie } from "./cookie";
import { isToken, randomToken, sha256 } from "./crypto";
import { CHALLENGES, getSettings, system } from "./options";

import type { DocumentData, Quickben } from "@quickben/core";

/** Input of {@link createChallenge}. */
export interface CreateChallengeInput<T> {
  /** Who the challenge is for, for example the user id the password check returned. */
  subject: string;
  /** The app's own data, stored as JSON. Read it back with {@link readChallenge}. */
  data?: T;
  /** Lifetime. Default 300 (5 minutes). */
  ttlSeconds?: number;
  /** Failures allowed before the challenge is deleted. Default 5. */
  maxAttempts?: number;
}

/** Result of {@link createChallenge}. */
export interface CreatedChallenge {
  /** Opaque id. Send it only in the cookie. */
  id: string;
  /** A `Set-Cookie` value with the id, for the challenge's lifetime. */
  cookie: string;
  expiresAt: string;
}

/** A live challenge. */
export interface Challenge<T = unknown> {
  subject: string;
  data: T;
  expiresAt: string;
  attempts: number;
  /** Failures left before the challenge is deleted. */
  remaining: number;
}

/** The challenge of a request's cookie, or an id. */
export type ChallengeSource = Request | string;

function positiveInteger(path: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new ValidationError([{ path, message: "Must be a positive integer" }]);
  }
}

/**
 * Start the second step of a login. The challenge is not a session: `sessionAuth` never
 * accepts its id. Create the session only after {@link consumeChallenge}.
 */
export async function createChallenge<T>(
  qb: Quickben,
  input: CreateChallengeInput<T>,
): Promise<CreatedChallenge> {
  const ttlSeconds = input.ttlSeconds ?? 300;
  const maxAttempts = input.maxAttempts ?? 5;
  positiveInteger("ttlSeconds", ttlSeconds);
  positiveInteger("maxAttempts", maxAttempts);
  if (input.subject === "") throw new ValidationError([{ path: "subject", message: "Required" }]);
  const settings = getSettings(qb);
  const id = randomToken();
  const expiresAt = new Date(settings.now().getTime() + ttlSeconds * 1000);
  const doc = await qb.create(
    CHALLENGES,
    {
      idHash: await sha256(id),
      subject: input.subject,
      data: input.data ?? null,
      expiresAt,
      maxAttempts,
    },
    system,
  );
  return {
    id,
    cookie: serializeCookie(settings.challengeCookieName, id, settings.cookie, ttlSeconds),
    expiresAt: doc.expiresAt as string,
  };
}

/** The live challenge document, or `null`. Deletes it when it expired. */
async function load(qb: Quickben, source: ChallengeSource): Promise<DocumentData | null> {
  const settings = getSettings(qb);
  const id = typeof source === "string" ? source : readCookie(source, settings.challengeCookieName);
  if (!isToken(id)) return null;
  const { docs } = await qb.find(
    CHALLENGES,
    { where: { idHash: { eq: await sha256(id) } }, limit: 1 },
    system,
  );
  const doc = docs[0];
  if (!doc) return null;
  if (settings.now().getTime() >= Date.parse(doc.expiresAt as string)) {
    await remove(qb, doc);
    return null;
  }
  return doc;
}

/** Delete a document. `false` when another call deleted it first. */
async function remove(qb: Quickben, doc: DocumentData): Promise<boolean> {
  try {
    await qb.delete(CHALLENGES, doc.id as string, system);
    return true;
  } catch (error) {
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

function toChallenge<T>(doc: DocumentData): Challenge<T> {
  const attempts = doc.attempts as number;
  return {
    subject: doc.subject as string,
    data: doc.data as T,
    expiresAt: doc.expiresAt as string,
    attempts,
    remaining: (doc.maxAttempts as number) - attempts,
  };
}

/** The live challenge, or `null` when it is missing or expired. */
export async function readChallenge<T = unknown>(
  qb: Quickben,
  source: ChallengeSource,
): Promise<Challenge<T> | null> {
  const doc = await load(qb, source);
  return doc ? toChallenge<T>(doc) : null;
}

/**
 * Count a failed attempt. Returns the failures left; at 0 the challenge is deleted and the
 * user must start the login again. `null` when the challenge is missing or expired.
 */
export async function recordChallengeFailure(
  qb: Quickben,
  source: ChallengeSource,
): Promise<{ remaining: number } | null> {
  const doc = await load(qb, source);
  if (!doc) return null;
  const attempts = (doc.attempts as number) + 1;
  const remaining = Math.max(0, (doc.maxAttempts as number) - attempts);
  if (remaining === 0) {
    await remove(qb, doc);
    return { remaining };
  }
  try {
    await qb.update(CHALLENGES, doc.id as string, { attempts }, system);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  return { remaining };
}

/**
 * Read and delete the challenge, once. Returns `null` when it is missing, expired or already
 * consumed by another request.
 */
export async function consumeChallenge<T = unknown>(
  qb: Quickben,
  source: ChallengeSource,
): Promise<Challenge<T> | null> {
  const doc = await load(qb, source);
  if (!doc || !(await remove(qb, doc))) return null;
  return toChallenge<T>(doc);
}

/** A `Set-Cookie` value that deletes the challenge cookie. Pass `qb` when you renamed it. */
export function clearChallengeCookie(qb?: Quickben): string {
  const settings = qb ? getSettings(qb) : undefined;
  return serializeCookie(
    settings?.challengeCookieName ?? "qb_challenge",
    "",
    settings?.cookie ?? {},
    0,
  );
}

/** Delete expired challenges. Returns how many were deleted. */
export async function deleteExpiredChallenges(qb: Quickben): Promise<number> {
  const now = getSettings(qb).now();
  let deleted = 0;
  for (;;) {
    const { docs } = await qb.find(
      CHALLENGES,
      { where: { expiresAt: { lte: now } }, limit: 100 },
      system,
    );
    for (const doc of docs) if (await remove(qb, doc)) deleted++;
    if (docs.length < 100) return deleted;
  }
}
