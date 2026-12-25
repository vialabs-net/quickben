# @quickben/auth-session

## 0.4.9

No changes in this release.

## 0.4.8

No changes in this release.

## 0.4.7

No changes in this release.

## 0.4.6

No changes in this release.

## 0.4.5

### Patch Changes

- 27ab93a: New package: server sessions, two-step login challenges and TOTP for apps that verify credentials themselves. `createSession` stores only the SHA-256 of the cookie token; `sessionAuth` resolves the session as an `AuthAdapter`. Stores no passwords.
  
  Pass the Quickben config to auth adapters so sessions can initialize on the first request.
  
  Merge concurrent in-memory changes to different fields and report when another transaction already deleted a document.
