import { defineCollection, fields as f } from "@quickben/core";

import { CHALLENGE_ATTEMPTS, CHALLENGES, SESSIONS, TOTP_STEPS } from "./options";

const deny = () => false;
/** Only trusted server code (`overrideAccess`) reads or writes these collections. */
const access = { read: deny, create: deny, update: deny, delete: deny };

/** Sessions. `tokenHash` is the SHA-256 of the cookie token; the token is never stored. */
export const sessionsCollection = defineCollection({
  slug: SESSIONS,
  labels: { singular: "Session", plural: "Sessions" },
  fields: {
    tokenHash: f.text({ required: true, unique: true, maxLength: 64 }),
    userId: f.text({ required: true, index: true, maxLength: 200 }),
    /** The `QuickbenUser` the app gave, extra fields included. */
    user: f.json({ required: true }),
    provider: f.text({ required: true, maxLength: 60 }),
    lastSeenAt: f.datetime({ required: true }),
    idleExpiresAt: f.datetime({ required: true }),
    absoluteExpiresAt: f.datetime({ required: true, index: true }),
    ip: f.text({ maxLength: 100 }),
    userAgent: f.text({ maxLength: 500 }),
    revokedAt: f.datetime(),
  },
  access,
  admin: { hidden: true },
});

/** Challenges of two-step logins. `idHash` is the SHA-256 of the cookie id. */
export const challengesCollection = defineCollection({
  slug: CHALLENGES,
  labels: { singular: "Login challenge", plural: "Login challenges" },
  fields: {
    idHash: f.text({ required: true, unique: true, maxLength: 64 }),
    subject: f.text({ required: true, maxLength: 200 }),
    data: f.json(),
    expiresAt: f.datetime({ required: true, index: true }),
    maxAttempts: f.number({ required: true, integer: true, min: 1 }),
  },
  access,
  admin: { hidden: true },
});

/**
 * One document per counted attempt of a challenge. `slot` (`<challenge id>:<n>`) is unique, so
 * parallel requests cannot count more than `maxAttempts` attempts.
 */
export const challengeAttemptsCollection = defineCollection({
  slug: CHALLENGE_ATTEMPTS,
  labels: { singular: "Login challenge attempt", plural: "Login challenge attempts" },
  fields: {
    challenge: f.text({ required: true, index: true, maxLength: 100 }),
    slot: f.text({ required: true, unique: true, maxLength: 120 }),
    expiresAt: f.datetime({ required: true, index: true }),
  },
  access,
  admin: { hidden: true },
});

/** Accepted TOTP time steps per key. `keyStep` is unique, so one code is accepted once. */
export const totpStepsCollection = defineCollection({
  slug: TOTP_STEPS,
  labels: { singular: "TOTP step", plural: "TOTP steps" },
  fields: {
    key: f.text({ required: true, index: true, maxLength: 200 }),
    step: f.number({ required: true, integer: true, min: 0 }),
    keyStep: f.text({ required: true, unique: true, maxLength: 230 }),
  },
  access,
  admin: { hidden: true },
});
