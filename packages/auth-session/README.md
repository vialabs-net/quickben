# @quickben/auth-session

Server sessions, two-step login challenges, TOTP codes and one-time codes for [Quickben](https://quickben.vialabs.net) apps that verify credentials themselves (a legacy password check, an OIDC provider). The package stores no passwords and no users.

```sh
pnpm add @quickben/auth-session
```

```ts
import { createSession, sessionAuth, sessionPlugin } from "@quickben/auth-session";
import { defineConfig, getQuickben } from "@quickben/core";

const sessions = sessionPlugin(); // idle 15 min, absolute 12 h, cookie qb_session

const config = defineConfig({
  db,
  collections: [],
  plugins: [sessions],
  auth: sessionAuth({ plugin: sessions }),
});

// After your app verified the user:
const qb = await getQuickben(config);
const { cookie } = await createSession(qb, {
  user: { id: "u1", roles: ["customer"] },
  provider: "legacy",
});
// Send `cookie` as the Set-Cookie header.
```

| Part       | Functions                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessions   | `createSession`, `getSession`, `updateSessionUser`, `revokeSession`, `revokeUserSessions`, `listUserSessions`, `clearSessionCookie`, `deleteExpiredSessions`   |
| Challenges | `createChallenge`, `reserveChallengeAttempt`, `readChallenge`, `recordChallengeFailure`, `consumeChallenge`, `clearChallengeCookie`, `deleteExpiredChallenges` |
| TOTP       | `newTotpSecret`, `totpUri`, `verifyTotp` (uses [`otpauth`](https://github.com/hectorm/otpauth))                                                                |
| Codes      | `codesPlugin`, `sendCode`, `readCode`, `confirmCode`, `maskEmail`                                                                                              |

- The session token is 32 random bytes in base64url, sent only in an `HttpOnly` cookie. The `auth_sessions` collection stores its SHA-256 hash.
- `sessionAuth` refuses expired and revoked sessions and challenge ids, and extends the idle expiry at most once per minute.
- `verifyTotp` accepts 6-digit, 30-second codes, 2 steps before and 1 after by default, and each time step once per `key`.
- `sendCode` sends a one-time code to an address, by email or by message. It needs only `codesPlugin({ secret })`, stores hashes, and limits wrong codes, resends and codes per day.

Docs, with a Next.js login example: https://quickben.vialabs.net/docs/auth/session
