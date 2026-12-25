# @quickben/plugin-support

## 0.4.8

### Patch Changes

- e78dac0: `support({ inbox })` receives the answers to its emails. Each case has its own reply address, and an answer is added to the history of its case, with a deadline to answer it. `sendgridInbound` reads the requests of SendGrid's Inbound Parse and checks their signature. `support-incidents` has the new column `replyCode` and `support-events` has `source`, both unique.

## 0.4.7

### Patch Changes

- 136717b: New plugin: a support desk. Detectors of the app open a case for each person who is stuck, staff works on them in boards by process, and a catalog of causes keeps the suggested reply, the deadlines and the figures. Replies leave once by email or by the channels of the app.
