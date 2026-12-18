---
"@quickben/auth-session": patch
---

New package: server sessions, two-step login challenges and TOTP for apps that verify credentials themselves. `createSession` stores only the SHA-256 of the cookie token; `sessionAuth` resolves the session as an `AuthAdapter`. Stores no passwords.
