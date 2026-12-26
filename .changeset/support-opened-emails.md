---
"@quickben/plugin-support": patch
---

`openTracking: { publicUrl }` tells when a person opens an email, in the history of the case. Each email leaves with a pixel of its own, served by `GET /support/opens/:id`. It leaves out the loads that Gmail makes on its own, and says when the mail app hides whether it was opened.

The suggested reply follows the cause of the case until someone writes, and choosing it no longer saves a draft that hides the next one. A question to the person goes before the signature, whatever the key of the `sender` variable. The note of a datum changes with what the detector sees, also in the signal that closes the case: `done` takes `data` too.
