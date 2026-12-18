import { ConflictError, ValidationError } from "@quickben/core";
import { Secret, TOTP } from "otpauth";

import { safeEqual } from "./crypto";
import { getSettings, system, TOTP_STEPS } from "./options";

import type { Quickben } from "@quickben/core";

const DIGITS = 6;
const PERIOD = 30;
const ALGORITHM = "SHA1";
const MAX_WINDOW = 10;

/** A new random secret (20 bytes) in base32, the format authenticator apps read. */
export function newTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

function parseSecret(secret: string): Secret {
  const normalized = secret.replaceAll(/[\s=]/g, "").toUpperCase();
  if (!/^[A-Z2-7]+$/.test(normalized)) {
    throw new ValidationError([{ path: "secret", message: "Must be a base32 string" }]);
  }
  return Secret.fromBase32(normalized);
}

/** Input of {@link totpUri}. */
export interface TotpUriInput {
  /** The app or company name shown in the authenticator app. */
  issuer: string;
  /** The account shown under the issuer, for example the user's email. */
  account: string;
  /** Base32 secret. */
  secret: string;
}

/**
 * An `otpauth://totp/…` URI (6 digits, 30 seconds, SHA-1) for an authenticator app. Render it
 * as a QR code in the app.
 */
export function totpUri(input: TotpUriInput): string {
  return new TOTP({
    issuer: input.issuer,
    label: input.account,
    secret: parseSecret(input.secret),
    algorithm: ALGORITHM,
    digits: DIGITS,
    period: PERIOD,
  }).toString();
}

/** Input of {@link verifyTotp}. */
export interface VerifyTotpInput {
  /** Base32 secret. */
  secret: string;
  /** The code the user typed. Spaces are ignored. */
  code: string;
  /**
   * Who the code belongs to, for example the user id. A time step is accepted for a key only
   * when it is later than the last step accepted for that key.
   */
  key: string;
  /** Time steps of 30 s accepted before and after the current one. Default `{ before: 2, after: 1 }`. */
  window?: { before?: number; after?: number };
}

function windowSize(path: string, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_WINDOW) {
    throw new ValidationError([{ path, message: "Must be an integer from 0 to 10" }]);
  }
  return value;
}

/** The latest time step in the window whose code matches, or `null`. */
function matchingStep(
  secret: Secret,
  code: string,
  now: number,
  before: number,
  after: number,
): number | null {
  const current = timeStep(now);
  let match: number | null = null;
  for (let step = current - before; step <= current + after; step++) {
    const expected = TOTP.generate({
      secret,
      algorithm: ALGORITHM,
      digits: DIGITS,
      period: PERIOD,
      timestamp: step * PERIOD * 1000,
    });
    if (safeEqual(expected, code)) match = step;
  }
  return match;
}

function timeStep(now: number): number {
  return Math.floor(now / 1000 / PERIOD);
}

async function latestStep(qb: Quickben, key: string): Promise<number | undefined> {
  const { docs } = await qb.find(
    TOTP_STEPS,
    { where: { key: { eq: key } }, sort: "-step", limit: 1 },
    system,
  );
  return docs[0]?.step as number | undefined;
}

/**
 * Check a 6-digit TOTP code. Returns `true` once per time step and key: the same code, or an
 * older one, is refused after a code was accepted for that key.
 */
export async function verifyTotp(qb: Quickben, input: VerifyTotpInput): Promise<boolean> {
  if (input.key === "") throw new ValidationError([{ path: "key", message: "Required" }]);
  const before = windowSize("window.before", input.window?.before ?? 2);
  const after = windowSize("window.after", input.window?.after ?? 1);
  const secret = parseSecret(input.secret);
  const code = input.code.replaceAll(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return false;
  const { now } = getSettings(qb);
  const step = matchingStep(secret, code, now().getTime(), before, after);
  if (step === null) return false;

  const last = await latestStep(qb, input.key);
  if (last !== undefined && step <= last) return false;
  try {
    await qb.create(
      TOTP_STEPS,
      { key: input.key, step, keyStep: `${input.key}:${String(step)}` },
      system,
    );
  } catch (error) {
    // Another request accepted the same code first.
    if (error instanceof ConflictError) return false;
    throw error;
  }
  const current = timeStep(now().getTime());
  if (step < current - before || step > current + after) return false;
  if ((await latestStep(qb, input.key)) !== step) return false;
  // Keep unique claims for any step that a verifier could still accept.
  await deleteOlderSteps(qb, input.key, Math.min(step, current - MAX_WINDOW));
  return true;
}

async function deleteOlderSteps(qb: Quickben, key: string, step: number): Promise<void> {
  const { docs } = await qb.find(
    TOTP_STEPS,
    { where: { key: { eq: key }, step: { lt: step } }, limit: 100, select: ["id"] },
    system,
  );
  for (const doc of docs) await qb.delete(TOTP_STEPS, doc.id, system).catch(() => undefined);
}
