# @quickben/plugin-support

## 0.4.16

### Patch Changes

- 34c0b13: The email about overdue cases also goes as HTML, with a button for each case. Mail on the iPhone could show the text version with the wrong characters. `sendgridEmail` has a new option, `clickTracking`: with `false`, SendGrid leaves the links as they are written.
- @quickben/plugin-templates@0.4.16

## 0.4.15

### Patch Changes

- 7f38f26: Receive what people write in a chat such as WhatsApp: `receiveMessage` saves each message in the case that talks with that phone, in the one the person has open or in a new one, and `chatChannel` answers while the provider allows it. `reportUndelivered` says that a message did not arrive. The new option `files` keeps images, sound, video and PDF files, and the page of a case plays the sound and the videos.
- @quickben/plugin-templates@0.4.15

## 0.4.14

### Patch Changes

- fcb1be8: A detector can give the record of a datum with `related`. The panel of the case links to it with `relatedLink`.
- @quickben/plugin-templates@0.4.14

## 0.4.13

### Patch Changes

- 2515525: `casesOf(qb, person)` returns the last cases of a person, for their page in the app.
- @quickben/plugin-templates@0.4.13

## 0.4.12

### Patch Changes

- 7d111ae: The history of a support case and its next email scroll as one page. An email that was sent can be read whole while another one is written.
- Updated dependencies [7d111ae]
  - @quickben/plugin-templates@0.4.12

## 0.4.11

### Patch Changes

- 4014a14: `openTracking: { publicUrl }` tells when a person opens an email, in the history of the case. Each email leaves with a pixel of its own, served by `GET /support/opens/:id`. It leaves out the loads that Gmail makes on its own, and says when the mail app hides whether it was opened.
  
  The suggested reply follows the cause of the case until someone writes, and choosing it no longer saves a draft that hides the next one. A question to the person goes before the signature, whatever the key of the `sender` variable. The note of a datum changes with what the detector sees, also in the signal that closes the case: `done` takes `data` too.
- Updated dependencies [4014a14]
  - @quickben/plugin-templates@0.4.11

## 0.4.10

### Patch Changes

- 0edaa11: The history of a case shows the photos the person sent. They load when they come into view, and grow in place when they are pressed. The other files are still links. An app with a `Content-Security-Policy` has to allow `blob:` in `img-src`.
  
  Facts take `card: "fallback"`: shown on the cards only when no other fact has a text there. A card no longer says what is not known, and the text `fact.unknownOne` is gone.
  
  The answer to an email proposes its subject, after `Re:`. An answer with only a photo no longer unfolds the message it quotes. The long values of the side panel go to the next line, and the notice of an email on its way out no longer keeps the height of the editor in a narrow window.
- Updated dependencies [3ad129d]
- Updated dependencies [0804963]
  - @quickben/plugin-templates@0.4.10

## 0.4.9

### Patch Changes

- d4ddc38: `templates({ emails })` adds emails whose text people edit in the admin, with drafts, versions, a preview, a test to the signed-in user and a way back to the original text. Define them with `defineEmailKind` and send them with `sendEmailTemplate`, which can limit the emails that each address gets. With only `emails`, the plugin does not add `brands`.
  
  The email editor of plugin-support is now in `@quickben/plugin-templates/email/editor`, and the format and HTML of its messages in `@quickben/plugin-templates/email`. plugin-support depends on plugin-templates. To override the texts of the editor, use the namespace `email-editor` instead of `support`.
  
  The brand of the emails takes `logoHeight`, the height of the logo in pixels. It is still 28 without it.
- 89bf6e6: `support({ team })` replaces `staff` and `canUse`: it lists who works in support, each person with the level `agent` or `lead`. Give `lead` to the people who had access before, and nobody loses anything. Only a lead assigns cases to other people, sees the load of the team, writes to groups and edits the catalog of causes. `support({ overdueEmails })` tells the team by email when a deadline passes. `people.describe` and `relatedLink` also get who reads the case, and `StaffActor` has `level`.
- 5a953c4: `support({ inbox })` reads the emails in a thread, one at a time, so a huge one does not stop the app. An email with more than 1000 parts, or that takes more than 20 seconds or 512 MB, goes to the team with its sender and its subject. The endpoint answers with `503` when 10 emails are being read. A case names up to 30 files of an email and counts the others. `sendgridInbound` checks the signature and reads the form in slices, so the app answers other requests meanwhile.
- Updated dependencies [d4ddc38]
  - @quickben/plugin-templates@0.4.9

## 0.4.8

### Patch Changes

- e78dac0: `support({ inbox })` receives the answers to its emails. Each case has its own reply address, and an answer is added to the history of its case, with a deadline to answer it. `sendgridInbound` reads the requests of SendGrid's Inbound Parse and checks their signature. `support-incidents` has the new column `replyCode` and `support-events` has `source`, both unique.

## 0.4.7

### Patch Changes

- 136717b: New plugin: a support desk. Detectors of the app open a case for each person who is stuck, staff works on them in boards by process, and a catalog of causes keeps the suggested reply, the deadlines and the figures. Replies leave once by email or by the channels of the app.
