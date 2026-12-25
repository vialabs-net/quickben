---
"@quickben/plugin-templates": patch
"@quickben/plugin-support": patch
---

`templates({ emails })` adds emails whose text people edit in the admin, with drafts, versions, a preview, a test to the signed-in user and a way back to the original text. Define them with `defineEmailKind` and send them with `sendEmailTemplate`, which can limit the emails that each address gets. With only `emails`, the plugin does not add `brands`.

The email editor of plugin-support is now in `@quickben/plugin-templates/email/editor`, and the format and HTML of its messages in `@quickben/plugin-templates/email`. plugin-support depends on plugin-templates. To override the texts of the editor, use the namespace `email-editor` instead of `support`.

The brand of the emails takes `logoHeight`, the height of the logo in pixels. It is still 28 without it.
