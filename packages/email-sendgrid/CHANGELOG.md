# @quickben/email-sendgrid

## 0.4.16

### Patch Changes

- 34c0b13: The email about overdue cases also goes as HTML, with a button for each case. Mail on the iPhone could show the text version with the wrong characters. `sendgridEmail` has a new option, `clickTracking`: with `false`, SendGrid leaves the links as they are written.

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

No changes in this release.

## 0.4.9

### Patch Changes

- 5a953c4: `support({ inbox })` reads the emails in a thread, one at a time, so a huge one does not stop the app. An email with more than 1000 parts, or that takes more than 20 seconds or 512 MB, goes to the team with its sender and its subject. The endpoint answers with `503` when 10 emails are being read. A case names up to 30 files of an email and counts the others. `sendgridInbound` checks the signature and reads the form in slices, so the app answers other requests meanwhile.

## 0.4.8

### Patch Changes

- e78dac0: `support({ inbox })` receives the answers to its emails. Each case has its own reply address, and an answer is added to the history of its case, with a deadline to answer it. `sendgridInbound` reads the requests of SendGrid's Inbound Parse and checks their signature. `support-incidents` has the new column `replyCode` and `support-events` has `source`, both unique.

## 0.4.7

No changes in this release.

## 0.4.6

No changes in this release.

## 0.4.5

No changes in this release.

## 0.4.4

No changes in this release.

## 0.4.3

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

### Patch Changes

- 7118b54: Transactional email.
  
  - `@quickben/core`: `EmailAdapter` (`send(message)` returns `sent`, `not_configured` or `failed`, never throws for provider errors), config `email` (read back as `qb.config.email`), `memoryEmail`, `disabledEmail`, `parseEmailAddress`, `isValidEmailAddress`, `prepareEmail`, `sendEmailRequest`, `resolveEmailApiKey`, `isRetryableStatus`.
  - `@quickben/email-resend`: new adapter for the Resend REST API. `idempotencyKey` goes in the `Idempotency-Key` header; a key that a header cannot carry is a non-retryable failure.
  - `@quickben/email-sendgrid`: new adapter for the SendGrid v3 Mail Send API. SendGrid has no idempotency header: the key goes in `custom_args.idempotency_key`.
  - `sendEmailRequest` sends only to `https://` URLs. Adapters take `allowHttp: true` for a local test server.
