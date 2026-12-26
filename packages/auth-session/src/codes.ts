import {
  ConfigError,
  ConflictError,
  defineCollection,
  definePlugin,
  fields as f,
  NotFoundError,
  pluginState,
  ValidationError,
} from "@quickben/core";

import { hmac, randomDigits, safeEqual, sha256 } from "./crypto";
import { system } from "./options";

import type { DocumentData, Plugin, Quickben } from "@quickben/core";

/** Slug of the collection that {@link codesPlugin} adds. */
export const CODES = "auth_codes";

const DAY_MS = 24 * 60 * 60 * 1000;
const deny = () => false;

/**
 * The last code of each purpose and subject, and the times each address got one. Only hashes:
 * no code and no address.
 */
export const codesCollection = defineCollection({
  slug: CODES,
  labels: { singular: "One-time code", plural: "One-time codes" },
  fields: {
    /** `<purpose>:<subject>`, or `<purpose>@<SHA-256 of the address>`. */
    key: f.text({ required: true, unique: true, maxLength: 400 }),
    /** Times of the last sends, in milliseconds. */
    sent: f.json({ required: true }),
    /** SHA-256 of the address the code went to. */
    address: f.text({ maxLength: 64 }),
    /** Empty once the code was used or guessed wrong too many times. */
    codeHash: f.text({ maxLength: 64 }),
    attempts: f.number({ integer: true, min: 0 }),
    expiresAt: f.datetime(),
    /** When the row stops counting for the limits. */
    staleAt: f.datetime({ required: true, index: true }),
  },
  access: { read: deny, create: deny, update: deny, delete: deny },
  admin: { hidden: true },
});

/** Options of {@link codesPlugin}. */
export interface CodesPluginOptions {
  /**
   * Signs the stored hashes, at least 16 characters. A code has few digits: without a secret,
   * its hash would give it away.
   */
  secret: string;
  /** Digits of a code, 4 to 10. Default 6. */
  digits?: number;
  /** Seconds a code can be used. Default 600 (10 minutes). */
  ttlSeconds?: number;
  /** Seconds before the same subject gets another code at the same address. Default 60. */
  resendSeconds?: number;
  /** Wrong codes accepted before the code stops working. Default 5. */
  maxAttempts?: number;
  /** Codes that a subject can ask for, and that an address can get, in 24 hours. Default 5. */
  maxPerDay?: number;
  /** Clock. Default `() => new Date()`. */
  now?: () => Date;
}

type CodesSettings = Required<CodesPluginOptions>;

const state = pluginState<CodesSettings>("@quickben/auth-session/codes");

function resolveOptions(options: CodesPluginOptions): CodesSettings {
  const settings = {
    digits: 6,
    ttlSeconds: 600,
    resendSeconds: 60,
    maxAttempts: 5,
    maxPerDay: 5,
    now: () => new Date(),
    ...options,
  };
  const { digits, ttlSeconds, resendSeconds, maxAttempts, maxPerDay } = settings;
  if (settings.secret.length < 16) {
    throw new ConfigError("codesPlugin: secret must have at least 16 characters");
  }
  for (const [name, value] of Object.entries({
    ttlSeconds,
    resendSeconds,
    maxAttempts,
    maxPerDay,
  })) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new ConfigError(`codesPlugin: ${name} must be a positive integer`);
    }
  }
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) {
    throw new ConfigError("codesPlugin: digits must be an integer from 4 to 10");
  }
  return settings;
}

/**
 * Adds the `auth_codes` collection: one-time codes that your app sends to an address, by email
 * or by message. It does not need `sessionPlugin()`.
 *
 * ```ts
 * export default defineConfig({ plugins: [codesPlugin({ secret: process.env.CODES_SECRET })] });
 * ```
 */
export function codesPlugin(options: CodesPluginOptions): Plugin<typeof codesCollection> {
  const settings = resolveOptions(options);
  return definePlugin({
    name: "auth-codes",
    collections: [codesCollection],
    onInit: (qb) => {
      state.set(qb.config, settings);
    },
  });
}

function settingsOf(qb: Quickben): CodesSettings {
  const settings = state.get(qb.config);
  if (!settings) {
    throw new ConfigError(
      "@quickben/auth-session: add codesPlugin() to the config's plugins before using codes",
    );
  }
  return settings;
}

/** Whose code it is. */
export interface CodeOwner {
  /** What the code is for, for example `verify-email`: lowercase letters, digits and `-`. */
  purpose: string;
  /** Who asks for it, for example the user id. A new code replaces the one before. */
  subject: string;
}

function keyOf({ purpose, subject }: CodeOwner): string {
  if (!/^[a-z][\da-z-]{0,59}$/.test(purpose)) {
    throw new ValidationError([
      { path: "purpose", message: "Use lowercase letters, digits and -" },
    ]);
  }
  if (subject === "" || subject.length > 300) {
    throw new ValidationError([{ path: "subject", message: "Use 1 to 300 characters" }]);
  }
  return `${purpose}:${subject}`;
}

const hashAddress = (to: string) => sha256(to.trim().toLowerCase());

/** A row, locked until the transaction ends. */
async function lock(tx: Quickben, key: string, staleAt: Date): Promise<DocumentData> {
  const { docs } = await tx.find(CODES, { where: { key: { eq: key } }, limit: 1 }, system);
  const [row] = docs;
  return row
    ? tx.update(CODES, row.id, {}, system)
    : tx.create(CODES, { key, sent: [], staleAt }, system);
}

/** Another request can create or delete the same row first: then the work starts over. */
async function transact<T>(qb: Quickben, work: (tx: Quickben) => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    try {
      return await qb.transaction(work);
    } catch (error) {
      const isRace = error instanceof ConflictError || error instanceof NotFoundError;
      if (!isRace || left === 0) throw error;
    }
  }
}

const sentOf = (row: DocumentData, now: number) =>
  (row.sent as number[]).filter((time) => time > now - DAY_MS);

const isLive = (row: DocumentData, now: number) =>
  typeof row.codeHash === "string" && Date.parse(row.expiresAt as string) > now;

/** Delete rows that no longer count for any limit. */
async function deleteStale(qb: Quickben, now: number): Promise<void> {
  const where = { staleAt: { lte: new Date(now) } };
  const { docs } = await qb.find(CODES, { where, limit: 50, select: ["id"] }, system);
  for (const doc of docs) {
    const id = doc.id;
    try {
      await qb.transaction(async (tx) => {
        // Another send may be using the row again: this waits for it.
        const row = await tx.update(CODES, id, {}, system);
        if (Date.parse(row.staleAt as string) <= now) await tx.delete(CODES, id, system);
      });
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
}

/** A code that the person can still type. */
export interface LiveCode {
  /** Seconds it still works. Not a date: the clock of a phone can be wrong. */
  expiresIn: number;
  /** Seconds before another one can go to the same address. */
  resendIn: number;
  /** Wrong codes accepted before it stops working. */
  remaining: number;
}

function liveCode(row: DocumentData, now: number, settings: CodesSettings): LiveCode {
  const last = Math.max(...(row.sent as number[]));
  return {
    expiresIn: Math.ceil((Date.parse(row.expiresAt as string) - now) / 1000),
    resendIn: Math.max(0, Math.ceil((last - now) / 1000) + settings.resendSeconds),
    remaining: settings.maxAttempts - (row.attempts as number),
  };
}

/** Input of {@link sendCode}. */
export interface SendCodeInput extends CodeOwner {
  /** The email address or the phone it goes to. Only its hash is stored. */
  to: string;
  /** Sends the code. After `false`, or an error, the code does not count for the limits. */
  deliver: (code: string) => Promise<boolean>;
}

/**
 * Result of {@link sendCode}. `waiting`: the code sent to that address moments ago still works.
 * `limited`: the subject or the address got the codes of a day. `failed`: `deliver` returned
 * `false`.
 */
export type SendCodeResult =
  ({ status: "sent" | "waiting" } & LiveCode) | { status: "limited" | "failed" };

/** Send a new code. It replaces the last one of the same purpose and subject. */
export async function sendCode(qb: Quickben, input: SendCodeInput): Promise<SendCodeResult> {
  const settings = settingsOf(qb);
  const key = keyOf(input);
  const address = await hashAddress(input.to);
  const keys = [key, `${input.purpose}@${address}`] as const;
  const code = randomDigits(settings.digits);
  const codeHash = await hmac(settings.secret, `${key}:${code}`);
  const now = settings.now().getTime();
  const staleAt = new Date(now + Math.max(DAY_MS, settings.ttlSeconds * 1000));
  await deleteStale(qb, now);

  const reserved = await transact(qb, async (tx): Promise<SendCodeResult> => {
    // Always in this order: the subject, then the address.
    const own = await lock(tx, keys[0], staleAt);
    const shared = await lock(tx, keys[1], staleAt);
    if (isLive(own, now) && own.address === address) {
      const live = liveCode(own, now, settings);
      if (live.resendIn > 0) return { status: "waiting", ...live };
    }
    const mine = sentOf(own, now);
    const theirs = sentOf(shared, now);
    if (Math.max(mine.length, theirs.length) >= settings.maxPerDay) return { status: "limited" };
    await tx.update(CODES, shared.id as string, { sent: [...theirs, now], staleAt }, system);
    const row = await tx.update(
      CODES,
      own.id as string,
      {
        sent: [...mine, now],
        address,
        codeHash,
        attempts: 0,
        expiresAt: new Date(now + settings.ttlSeconds * 1000),
        staleAt,
      },
      system,
    );
    return { status: "sent", ...liveCode(row, now, settings) };
  });
  if (reserved.status !== "sent") return reserved;

  let isOut = false;
  try {
    isOut = await input.deliver(code);
  } finally {
    if (!isOut) await transact(qb, (tx) => takeBack(tx, keys, { codeHash, now, staleAt }));
  }
  return isOut ? reserved : { status: "failed" };
}

/** Undo a send that did not go out. */
async function takeBack(
  tx: Quickben,
  keys: readonly string[],
  { codeHash, now, staleAt }: { codeHash: string; now: number; staleAt: Date },
): Promise<void> {
  for (const key of keys) {
    const row = await lock(tx, key, staleAt);
    const sent = (row.sent as number[]).filter((time, index, all) => index !== all.indexOf(now));
    const isLast = row.codeHash === codeHash;
    await tx.update(
      CODES,
      row.id as string,
      { sent, ...(isLast ? { codeHash: null } : {}) },
      system,
    );
  }
}

/** The code that a person can still type, or `null`. It never returns the digits. */
export async function readCode(qb: Quickben, owner: CodeOwner): Promise<LiveCode | null> {
  const settings = settingsOf(qb);
  const where = { key: { eq: keyOf(owner) } };
  const [row] = (await qb.find(CODES, { where, limit: 1 }, system)).docs;
  const now = settings.now().getTime();
  return row && isLive(row, now) ? liveCode(row, now, settings) : null;
}

/** Input of {@link confirmCode}. */
export interface ConfirmCodeInput extends CodeOwner {
  /** The code the person typed. Spaces are ignored. */
  code: string;
  /** Pass it when the person could have changed the address after the code was sent. */
  to?: string;
}

/**
 * Result of {@link confirmCode}. After `wrong` with 0 `remaining` the person has to ask for
 * another code. `expired`: there is no code to type, or it stopped working.
 */
export type ConfirmCodeResult =
  { status: "confirmed" | "expired" } | { status: "wrong"; remaining: number };

/** Check a code. A right one works once, and each wrong one counts, also in parallel. */
export async function confirmCode(
  qb: Quickben,
  input: ConfirmCodeInput,
): Promise<ConfirmCodeResult> {
  const settings = settingsOf(qb);
  const key = keyOf(input);
  const typed = await hmac(settings.secret, `${key}:${input.code.replaceAll(/\s/g, "")}`);
  const address = input.to === undefined ? null : await hashAddress(input.to);
  return transact(qb, async (tx): Promise<ConfirmCodeResult> => {
    const { docs } = await tx.find(CODES, { where: { key: { eq: key } }, limit: 1 }, system);
    const [found] = docs;
    if (!found) return { status: "expired" };
    const row = await tx.update(CODES, found.id, {}, system);
    if (!isLive(row, settings.now().getTime())) return { status: "expired" };
    if (address !== null && row.address !== address) return { status: "expired" };
    if (safeEqual(row.codeHash as string, typed)) {
      await tx.update(CODES, row.id, { codeHash: null }, system);
      return { status: "confirmed" };
    }
    const attempts = (row.attempts as number) + 1;
    const remaining = settings.maxAttempts - attempts;
    await tx.update(
      CODES,
      row.id,
      { attempts, ...(remaining === 0 ? { codeHash: null } : {}) },
      system,
    );
    return { status: "wrong", remaining };
  });
}

/** They say nothing about the person: `gmail.com`, `yahoo.co.uk`. */
const MAILBOX_PROVIDERS = new Set([
  "aol",
  "gmail",
  "gmx",
  "googlemail",
  "hotmail",
  "icloud",
  "live",
  "mac",
  "me",
  "msn",
  "outlook",
  "pm",
  "proton",
  "protonmail",
  "yahoo",
  "ymail",
  "zoho",
]);

function isMailboxProvider(domain: string): boolean {
  const [name = "", ...rest] = domain.toLowerCase().split(".");
  return MAILBOX_PROVIDERS.has(name) && /^(?:com?\.)?[a-z]{2,3}$/.test(rest.join("."));
}

/** The same dots for every length, so they do not tell it. */
const hide = (text: string) => `${text.length > 1 ? (text[0] ?? "") : ""}•••••••`;

/**
 * An address that its owner recognizes and others cannot read: `a•••••••@gmail.com`. The domain
 * stays only when it belongs to a public provider: `a•••••••@e•••••••.com`.
 */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf("@");
  const name = address.slice(0, at);
  const domain = address.slice(at + 1);
  if (isMailboxProvider(domain)) return `${hide(name)}@${domain}`;
  const dot = domain.lastIndexOf(".");
  return `${hide(name)}@${hide(domain.slice(0, dot))}${domain.slice(dot)}`;
}
