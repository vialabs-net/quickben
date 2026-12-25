---
"@quickben/core": patch
"@quickben/email-sendgrid": patch
"@quickben/plugin-support": patch
---

`support({ inbox })` receives the answers to its emails. Each case has its own reply address, and an answer is added to the history of its case, with a deadline to answer it. `sendgridInbound` reads the requests of SendGrid's Inbound Parse and checks their signature. `support-incidents` has the new column `replyCode` and `support-events` has `source`, both unique.
