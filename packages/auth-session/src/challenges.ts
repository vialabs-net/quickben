import { ConflictError, NotFoundError, ValidationError } from "@quickben/core";

import { readCookie, serializeCookie } from "./cookie";
import { isToken, randomToken, sha256 } from "./crypto";
import { CHALLENGE_ATTEMPTS, CHALLENGES, getSettings, system } from "./options";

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

/** Delete the challenge and its attempts. `false` when another call deleted it first. */
async function remove(qb: Quickben, doc: DocumentData): Promise<boolean> {
  let removed = true;
  try {
    await qb.delete(CHALLENGES, doc.id as string, system);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    removed = false;
  }
  await deleteAttempts(qb, { challenge: { eq: doc.id as string } });
  return removed;
}

async function deleteAttempts(
  qb: Quickben,
  where: { challenge: { eq: string } } | { expiresAt: { lte: Date } },
): Promise<void> {
  for (;;) {
    const { docs } = await qb.find(
      CHALLENGE_ATTEMPTS,
      { where, limit: 100, select: ["id"] },
      system,
    );
    for (const attempt of docs) await deleteAttempt(qb, attempt.id);
    if (docs.length < 100) return;
  }
}

async function deleteAttempt(qb: Quickben, id: string): Promise<void> {
  try {
    await qb.delete(CHALLENGE_ATTEMPTS, id, system);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
}

function countAttempts(qb: Quickben, doc: DocumentData): Promise<number> {
  return qb.count(CHALLENGE_ATTEMPTS, { where: { challenge: { eq: doc.id as string } } }, system);
}

/**
 * Count one attempt. Each attempt takes a unique slot, so parallel calls never count more than
 * `maxAttempts`. Returns the attempt number, or `null` when every slot is taken.
 */
async function takeSlot(qb: Quickben, doc: DocumentData): Promise<number | null> {
  const max = doc.maxAttempts as number;
  const id = doc.id as string;
  const expiresAt = doc.expiresAt as string;
  for (let n = (await countAttempts(qb, doc)) + 1; n <= max; n++) {
    let attempt: DocumentData;
    try {
      attempt = await qb.create(
        CHALLENGE_ATTEMPTS,
        { challenge: id, slot: `${id}:${String(n)}`, expiresAt },
        system,
      );
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      continue;
    }
    const { now } = getSettings(qb);
    if (
      now().getTime() < Date.parse(expiresAt) &&
      (await qb.count(CHALLENGES, { where: { id: { eq: id } } }, system)) > 0
    )
      return n;
    await deleteAttempt(qb, attempt.id as string);
    return null;
  }
  return null;
}

function toChallenge<T>(doc: DocumentData, attempts: number): Challenge<T> {
  return {
    subject: doc.subject as string,
    data: doc.data as T,
    expiresAt: doc.expiresAt as string,
    attempts,
    remaining: Math.max(0, (doc.maxAttempts as number) - attempts),
  };
}

/** The live challenge, or `null` when it is missing or expired. Counts no attempt. */
export async function readChallenge<T = unknown>(
  qb: Quickben,
  source: ChallengeSource,
): Promise<Challenge<T> | null> {
  const doc = await load(qb, source);
  return doc ? toChallenge<T>(doc, await countAttempts(qb, doc)) : null;
}

/**
 * Count an attempt before checking the user's code, and return the challenge. Returns `null`
 * when the challenge is missing, expired or has no attempts left. Granted attempts can
 * complete until the challenge expires or is consumed.
 */
export async function reserveChallengeAttempt<T = unknown>(
  qb: Quickben,
  source: ChallengeSource,
): Promise<Challenge<T> | null> {
  const doc = await load(qb, source);
  if (!doc) return null;
  const attempt = await takeSlot(qb, doc);
  return attempt === null ? null : toChallenge<T>(doc, attempt);
}

/**
 * Count a failed attempt. Returns the failures left; at 0 the challenge is deleted and the
 * user must start the login again. `null` when the challenge is missing or expired. Do not
 * call it after {@link reserveChallengeAttempt}: that already counted the attempt.
 */
export async function recordChallengeFailure(
  qb: Quickben,
  source: ChallengeSource,
): Promise<{ remaining: number } | null> {
  const doc = await load(qb, source);
  if (!doc) return null;
  const attempt = await takeSlot(qb, doc);
  const remaining = attempt === null ? 0 : (doc.maxAttempts as number) - attempt;
  if (remaining === 0) await remove(qb, doc);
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
  if (!doc) return null;
  const attempts = await countAttempts(qb, doc);
  if (!(await remove(qb, doc))) return null;
  return toChallenge<T>(doc, attempts);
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
    if (docs.length < 100) break;
  }
  await deleteAttempts(qb, { expiresAt: { lte: now } });
  return deleted;
}
