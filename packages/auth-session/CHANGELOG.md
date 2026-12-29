# @quickben/auth-session

## 0.4.16

No changes in this release.

## 0.4.15

No changes in this release.

## 0.4.14

No changes in this release.

## 0.4.13

No changes in this release.

## 0.4.12

No changes in this release.

## 0.4.11

No changes in this release.

## 0.4.10

### Patch Changes

- b6c5429: `codesPlugin()` adds one-time codes that your app sends to an address, by email or by message. `sendCode` writes a code and calls your `deliver`, `confirmCode` checks what the person typed, and `readCode` tells whether a code still works. The plugin stores only hashes and limits wrong codes, the time between two codes and the codes of a day, by person and by address. It does not need `sessionPlugin()`. `maskEmail` writes an address so that only its owner recognizes it.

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
