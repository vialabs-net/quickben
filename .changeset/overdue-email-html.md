---
"@quickben/plugin-support": patch
"@quickben/email-sendgrid": patch
---

The email about overdue cases also goes as HTML, with a button for each case. Mail on the iPhone could show the text version with the wrong characters. `sendgridEmail` has a new option, `clickTracking`: with `false`, SendGrid leaves the links as they are written.
