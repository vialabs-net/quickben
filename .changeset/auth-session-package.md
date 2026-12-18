---
"@quickben/auth-session": patch
"@quickben/core": patch
"@quickben/db-memory": patch
"@quickben/next": patch
"@quickben/openapi": patch
---

New package: server sessions, two-step login challenges and TOTP for apps that verify credentials themselves. `createSession` stores only the SHA-256 of the cookie token; `sessionAuth` resolves the session as an `AuthAdapter`. Stores no passwords.

Pass the Quickben config to auth adapters so sessions can initialize on the first request.

Merge concurrent in-memory changes to different fields and report when another transaction already deleted a document.
