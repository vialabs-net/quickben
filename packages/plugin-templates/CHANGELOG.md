# @quickben/plugin-templates

## 0.4.16

No changes in this release.

## 0.4.15

No changes in this release.

## 0.4.14

No changes in this release.

## 0.4.13

No changes in this release.

## 0.4.12

### Patch Changes

- 7d111ae: The history of a support case and its next email scroll as one page. An email that was sent can be read whole while another one is written.

## 0.4.11

### Patch Changes

- 4014a14: The brand of the emails takes a `signature`: a card at the end with the logo, who writes, the team and the site. When a message ends with a name and the team in the next line, the card takes them. `logoWidth` keeps the place of the logo until it loads.

## 0.4.10

### Patch Changes

- 3ad129d: The subject of an email is on the same baseline as its label. The main buttons show when they are pressed.
- 0804963: A kind of email can have its own `footer`, and `limit: false` leaves its emails out of `templates({ emails: { limit } })`. A text variable can be `required` too: the email is not published without it.

## 0.4.9

### Patch Changes

- d4ddc38: `templates({ emails })` adds emails whose text people edit in the admin, with drafts, versions, a preview, a test to the signed-in user and a way back to the original text. Define them with `defineEmailKind` and send them with `sendEmailTemplate`, which can limit the emails that each address gets. With only `emails`, the plugin does not add `brands`.
  
  The email editor of plugin-support is now in `@quickben/plugin-templates/email/editor`, and the format and HTML of its messages in `@quickben/plugin-templates/email`. plugin-support depends on plugin-templates. To override the texts of the editor, use the namespace `email-editor` instead of `support`.
  
  The brand of the emails takes `logoHeight`, the height of the logo in pixels. It is still 28 without it.

## 0.4.8

No changes in this release.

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

### Patch Changes

- 763f93a: Native selects inside `.qb-root` hide the browser's arrow and draw their own chevron at the inline end (also in right-to-left text), with the same space before the text and after the chevron. New theme tokens `--qb-select-chevron`, `--qb-select-chevron-inset` and `--qb-select-chevron-space` (`selectChevron`, `selectChevronInset`, `selectChevronSpace` in `theme`). `multiple` and `size` > 1 selects keep the native look. `Select` gains `inline`, a borderless select for a pill with its own padding. The templates editor's selects keep the chevron clear of their text.

## 0.4.1

No changes in this release.

## 0.4.0

### Patch Changes

- Updated dependencies [932d404]
- Updated dependencies [6d8e9cb]
- Updated dependencies [42af925]
  - @quickben/admin@0.4.0
  - @quickben/core@0.4.0
  - @quickben/next@0.4.0

## 0.3.1

### Patch Changes

- 62d9804: Admin gaps found by the first embedded host app:
  
  - `pageTitle: "none"` hides page titles and breadcrumbs (admin and plugin pages); `getAdminNav(…, { pathname }).page` gives the title and breadcrumb to the host.
  - The dashboard tells "nothing set up yet" from "no access".
  - Layout tokens: `--qb-card-radius`, `--qb-card-padding`, `--qb-title-size`, `--qb-title-weight`, `--qb-heading-size`, `--qb-heading-weight`, `--qb-table-row-height`.
  - `json` fields whose schema is a list of objects get a row editor (`FieldMeta.rows`, `jsonRowColumns`, `RowsEditor`); plugin-connections uses it for LLM models.
  - Selects and relation chips fit their column; tables scroll in their own box and never widen the page.
  - `ListToolbar` in `@quickben/admin/ui`; the connections and credentials lists get search and filters.
- 11e160b: Gaps found by the first real host app, all additive:
  
  - `@quickben/core`: `customAuth({ getUser })` and `chainAuth(...adapters)` (first user wins; `null` or `UnauthorizedError` moves to the next adapter). `ctx.preserveTimestamps` with `overrideAccess: true` keeps `createdAt` and `updatedAt` from the input, for imports. `defineCollection({ trackAuthor: true })` adds `createdBy` and `updatedBy`, set from `ctx.user.id`. `pluginState(id)` keeps per-config plugin state on `globalThis`.
  - `@quickben/next`: imports `next/headers.js` and `next/server.js`, so the built package loads in plain Node ESM.
  - `@quickben/auth-firebase`: `session: { read(req) → uid | null, loadUser? }` resolves the host's own session instead of the Firebase session cookie. Bearer ID tokens still work. Firebase SDK service and permission errors propagate instead of allowing a later auth adapter to authenticate the request.
  - `@quickben/plugin-connections`: `connections({ modelSchema: (base) => base.extend({ … }) })` adds keys to LLM model entries; `ModelOf<typeof plugin>` types them in `resolveLanguageModel`.
  - Tenancy, templates, doc reader and connections: plugin state survives dev hot reloads.

## 0.3.0

### Minor Changes

- 2aa9bd5: Admin languages, embedded mode and theme tokens.
  
  - `@quickben/core`: `LocalizedText` labels (string or per-locale record) for collections, fields, modules, nav items and `admin.title`. `admin.locale`, `admin.messages`, `admin.timeZone`. `localize`, `negotiateLocale`, `localeFromRequest`.
  - `@quickben/next`: `getMeta` and `collectionMeta` take `{ locale }` and return plain strings.
  - `@quickben/admin`: `@quickben/admin/i18n` with `defineMessages`, `useAdminI18n`, `createAdminI18n`, `missingMessages`; English and Spanish catalogs. `i18n` in page, view and sidebar props. `chrome: "none"`, `getAdminNav`, `getAdminLocale`, `getAdminI18n`. Public `--qb-*` theme tokens with light and dark defaults.
  - Plugins: every admin page uses its own message catalog (English and Spanish) and the theme tokens. `createOrganizationSwitcher` in `@quickben/plugin-tenancy/admin`.
- 102d4f2: Files and storage adapters.
  
  - `@quickben/core`: `StorageAdapter` (`put`, `get`, `getBytes`, `head`, `delete`, optional `signedUrl`), `assertStorageKey`, `memoryStorage`, `sniffMime`, `detectMime`. Config `storage`. `fields.file({ accept, maxBytes, storage })` stores `{ key, name, mime, size, sha256 }`; uploads are checked by their first bytes. Replaced and deleted files are removed after the commit; files of a rolled-back transaction are removed. `qb.readFile(slug, id, field, ctx)` follows read access.
  - `@quickben/db-drizzle`: file fields are JSON columns.
  - `@quickben/next`: `POST` and `PATCH` accept `multipart/form-data` (`_payload` JSON part, one part per file field, `maxUploadBytes`). `GET /:collection/:id/:field` streams a file. `_meta` describes `accept` and `maxBytes`.
  - `@quickben/admin`: file input with image and PDF preview, size check and a remove checkbox. Option `apiBasePath` (default `/api`).
  - `@quickben/storage-local`, `@quickben/storage-gcs`, `@quickben/storage-s3`: new storage adapters. The cloud SDKs are optional peer dependencies.
  - `@quickben/plugin-doc-reader`: `files` takes a `StorageAdapter`; the default is the config `storage`, else memory. `FileStore`, `memoryFileStore` and `localFileStore` are deprecated and still work.
  - `@quickben/plugin-templates`: brands have a `logoFile` file field (option `storage`, default the config `storage`). Without storage the brand form keeps the old `data:` URL `logo`. `migrateBrandLogos(qb)` moves old logos to `logoFile`.
  
  Not breaking for existing apps. The `brands` collection gets a `logoFile` column: run your migration tool if you do not use `push`. Admin uploads go through server actions, whose body limit is 1 MB by default (`experimental.serverActions.bodySizeLimit`).

### Patch Changes

- 66c95ed: Field access rules, `afterCommit` hooks and time zones for date inputs.
  
  - `@quickben/core`: field `access: { read, create, update }` returning booleans. Unreadable fields are removed from documents and `select` and rejected in `where` and `sort` (`ValidationError`). Input that sets an unwritable field throws `ForbiddenError` with `fields`. `checkFieldAccess`. `afterCommit` hooks run after the outermost transaction commits, with a non-transactional `qb`; errors are logged. `timeZone` in `defineConfig` and on `date`/`datetime` fields: `Date`, offset and offset-less inputs resolve in it (default `UTC`); the server time zone is never used. Strings in other formats are rejected in `where`. Helpers: `formatDateValue`, `zonedTimeToUtc`, `localDateTime`, `dateInTimeZone`, `isTimeZone`.
  - `@quickben/next`: `/_meta` leaves out unreadable fields and gives each field `access: { create, update }` and date fields `timeZone`. `FORBIDDEN` from field rules has `details: { fields }`.
  - `@quickben/admin`: unreadable fields are not shown; unwritable fields are read-only and not submitted. `datetime-local` inputs use the admin time zone, which defaults to the config `timeZone`. Message key `edit.utc` is now `edit.timeZone` (`{zone}`).
  - `@quickben/plugin-templates`: dates are formatted with `formatDateValue`.
- Updated dependencies [2aa9bd5]
- Updated dependencies [66c95ed]
- Updated dependencies [102d4f2]
- Updated dependencies [1396c30]
  - @quickben/core@0.3.0
  - @quickben/next@0.3.0
  - @quickben/admin@0.3.0

## 0.2.0

### Patch Changes

- @quickben/admin@0.2.0
  - @quickben/core@0.2.0
  - @quickben/next@0.2.0

## 0.1.0

### Minor Changes

- 773a6c8: New `@quickben/plugin-templates` 0.1.0: brands, versioned document templates per kind (one draft and one immutable published version), kinds registered with `defineTemplateKind`, a condition language without eval, validation that points at nodes, HTML rendering with a letterhead, a pluggable PDF renderer with a Chromium implementation (`@quickben/plugin-templates/chromium`), and an admin extension with a lazy-loaded TipTap editor, live preview, publishing and a Brand page (`@quickben/plugin-templates/admin`).

### Patch Changes

- Updated dependencies [e70ef29]
- Updated dependencies [d62a1a8]
- Updated dependencies [811793e]
- Updated dependencies [991ab37]
- Updated dependencies [745dd01]
- Updated dependencies [eb5c707]
  - @quickben/core@0.1.0
  - @quickben/next@0.1.0
  - @quickben/admin@0.1.0
