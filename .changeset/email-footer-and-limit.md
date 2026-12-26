---
"@quickben/plugin-templates": patch
---

A kind of email can have its own `footer`, and `limit: false` leaves its emails out of `templates({ emails: { limit } })`. A text variable can be `required` too: the email is not published without it.
