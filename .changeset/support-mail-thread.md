---
"@quickben/email-sendgrid": patch
"@quickben/plugin-support": patch
---

`support({ inbox })` reads the emails in a thread, one at a time, so a huge one does not stop the app. An email with more than 1000 parts, or that takes more than 20 seconds or 512 MB, goes to the team with its sender and its subject. The endpoint answers with `503` when 10 emails are being read. A case names up to 30 files of an email and counts the others. `sendgridInbound` checks the signature and reads the form in slices, so the app answers other requests meanwhile.
