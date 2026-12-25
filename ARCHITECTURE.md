# Quickben architecture

Quickben is a Next.js-native framework for business apps. You declare **collections** (typed data with fields, access rules and hooks) in one config. Quickben gives you a typed server API, REST route handlers, an admin UI and plugins such as multi-tenancy, on your own database.

Payload CMS is the reference for intent: code-first config, admin generated from config, a local API, plugins. Quickben has fewer concepts: plain objects and functions, no custom bundler, no global state beyond one cached instance per config.

It is the open-source foundation under real products. The first is a private multi-tenant CRM. Anything generic belongs here: tenancy, users and access, admin shell, settings, integrations (connections and credentials), document templates, document reading, release tooling. A product only adds its domain collections and screens.

This file describes what exists. Sections marked **Planned** describe agreed design that is not built yet.

## Principles

1. **One config, full inference.** `defineConfig({ db, collections, plugins, auth, admin })` in `quickben.config.ts`. Document, input and filter types are inferred from field definitions. No code generation for types.
2. **Storage-agnostic core.** `@quickben/core` never imports a database library. Adapters implement a small `DatabaseAdapter` interface with a portable query model. Relational and document stores can both implement it. Adapters expose their native client for custom queries.
3. **Next.js App Router native.** Two catch-all files wire everything (see [Next.js integration](#nextjs-integration)).
4. **Small surface, plain objects.** Collections, fields, access, hooks, plugins, modules, nav. Each is a plain object or function, with a `define*` helper where inference needs one.
5. **Secure by default.** Without an access rule only authenticated users get access. The local API enforces access unless `overrideAccess: true`. Input is validated with Zod schemas generated from fields.
6. **Monorepo, small packages, independent tests.** pnpm workspaces, Turborepo, Changesets. ESM only, TypeScript strict, `exports` maps, tsdown builds, Vitest.

## Repository

| Path                         | Package                                     | Status |
| ---------------------------- | ------------------------------------------- | ------ |
| `packages/core`              | `@quickben/core`                            | Exists |
| `packages/db-memory`         | `@quickben/db-memory`                       | Exists |
| `packages/adapter-tests`     | `@quickben/adapter-tests` (private)         | Exists |
| `tooling/tsconfig`           | `@quickben/tsconfig` (private)              | Exists |
| `tooling/eslint-config`      | `@quickben/eslint-config` (private)         | Exists |
| `packages/db-drizzle`        | `@quickben/db-drizzle`                      | Exists |
| `packages/next`              | `@quickben/next`                            | Exists |
| `packages/openapi`           | `@quickben/openapi`                         | Exists |
| `packages/admin`             | `@quickben/admin`                           | Exists |
| `packages/plugin-tenancy`    | `@quickben/plugin-tenancy`                  | Exists |
| `packages/plugin-doc-reader` | `@quickben/plugin-doc-reader`               | Exists |
| `packages/plugin-files`      | `@quickben/plugin-files`                    | Exists |
| `packages/plugin-templates`  | `@quickben/plugin-templates`                | Exists |
| `packages/plugin-support`    | `@quickben/plugin-support`                  | Exists |
| `packages/storage-local`     | `@quickben/storage-local`                   | Exists |
| `packages/storage-gcs`       | `@quickben/storage-gcs`                     | Exists |
| `packages/storage-s3`        | `@quickben/storage-s3`                      | Exists |
| `packages/email-resend`      | `@quickben/email-resend`                    | Exists |
| `packages/email-sendgrid`    | `@quickben/email-sendgrid`                  | Exists |
| `packages/api-access`        | `@quickben/api-access`                      | Exists |
| `packages/auth-session`      | `@quickben/auth-session`                    | Exists |
| `packages/create-quickben`   | `create-quickben`                           | Exists |
| `apps/docs`                  | Nextra site at https://quickben.vialabs.net | Exists |
| `apps/playground`            | Next.js app using everything (PGlite)       | Exists |

Dependencies point one way: adapters and other packages depend on `@quickben/core` (as a peer dependency). Core depends only on Zod. `@quickben/api-access` depends on nothing.

### Tooling

| Tool       | Version                          | Notes                                                                                                                |
| ---------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Node.js    | ≥ 22.18 (CI: 22 and 24, dev: 24) |                                                                                                                      |
| pnpm       | 12                               | Pinned in `packageManager`. Use Corepack.                                                                            |
| TypeScript | 6.0                              | typescript-eslint and eslint-plugin-sonarjs do not support TypeScript 7 yet.                                         |
| ESLint     | 10                               | Flat config in `tooling/eslint-config`: typescript-eslint strict type-checked, sonarjs, import-x (order, no cycles). |
| tsdown     | 0.23                             | ESM + `.d.ts`, `publint` on every build.                                                                             |
| Vitest     | 5                                | Type tests (`*.test-d.ts`) run with the unit tests.                                                                  |

TypeScript presets use `moduleResolution: "bundler"`. Packages are bundled by tsdown and apps by Next.js, so source imports have no `.js` extensions and the published output is plain Node ESM with an `exports` map (`types` + `default`).

## Core concepts

### Collections and fields

```ts
const posts = defineCollection({
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  fields: {
    title: f.text({ required: true, maxLength: 200 }),
    status: f.select({ options: ["draft", "published"], required: true, default: "draft" }),
    author: f.relation({ to: "users" }),
    tags: f.relation({ to: "tags", many: true }),
    publishedAt: f.datetime(),
    meta: f.json({ schema: z.object({ noIndex: z.boolean() }) }),
  },
  access: { read: () => true, update: ({ user }) => (user ? { author: { eq: user.id } } : false) },
  hooks: { beforeChange: [({ data }) => data] },
  admin: { useAsTitle: "title", defaultColumns: ["title", "status", "publishedAt"] },
});
```

| Field              | Stored value                              | Options beyond the common ones                          |
| ------------------ | ----------------------------------------- | ------------------------------------------------------- |
| `text`, `textarea` | string                                    | `minLength`, `maxLength`                                |
| `email`            | string                                    | `minLength`, `maxLength`                                |
| `url`              | string (`http`/`https` only)              | `minLength`, `maxLength`                                |
| `number`           | number                                    | `integer`, `min`, `max`                                 |
| `boolean`          | boolean                                   |                                                         |
| `date`             | `"YYYY-MM-DD"`                            | `timeZone`; input also accepts `Date` and ISO datetimes |
| `datetime`         | ISO 8601 UTC string                       | `timeZone`; input also accepts `Date` and offsets       |
| `select`           | one option, or an array with `many: true` | `options`, `many`                                       |
| `relation`         | id, or ids with `many: true`              | `to`, `many`                                            |
| `json`             | JSON value                                | `schema` (Zod) types and validates it                   |
| `file`             | `{ key, name, mime, size, sha256 }`       | `accept`, `maxBytes` (default 10 MB), `storage`         |

Common options: `required`, `unique`, `index`, `default` (value or function), `label`, `description`, `validate`, `access { read, create, update }`, `admin { hidden, readOnly, width, component }`. `component` names a custom admin input (see `@quickben/admin`); core stores only the name.

Rules:

- Every document has `id`, `createdAt` and `updatedAt` (ISO strings).
- `trackAuthor: true` on a collection adds `createdBy` and `updatedBy` text fields, typed in `InferDoc`. A `beforeChange` hook (before the collection's own) sets them to `ctx.user.id`: both on create, `updatedBy` on update. Without a user, create stores `null` and update keeps the old value. Field rules deny writes from users; `overrideAccess` code can set them. The admin shows them read-only.
- `required` fields are never `null`. Other fields are `null` when unset.
- `many` fields are arrays, never `null` (`[]` when unset). `required` on a `many` field means at least one value. Values must be unique within the array.
- `default` makes a field optional on create.
- Slugs: lowercase letters, digits, `-`, `_`. Field names: letters, digits, `_`, unique without case (SQLite columns ignore case). `id`, `createdAt`, `updatedAt`, `and`, `or` are reserved, also in other cases.
- Labels default to the humanized slug and field name.
- Time zones: `date` and `datetime` inputs resolve in the field `timeZone`, then the config `timeZone`, then `UTC`. Core never reads the server time zone. `YYYY-MM-DD` and ISO strings without an offset are wall-clock values in that zone. `Date` values and strings with an offset are instants; a `date` field stores the calendar date of the instant in the zone. `where` operands resolve the same way. Other string formats are rejected. `formatDateValue(value, { locale, timeZone })` formats values for people; `date` values never shift.

### Type inference

| Type                           | Shape                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| `InferDoc<typeof posts>`       | System fields + every field (`T`, `T \| null` or `T[]`).                             |
| `InferCreateInput<…>`          | Required fields without default are required. `id` is optional. Dates accept `Date`. |
| `InferUpdateInput<…>`          | Every field optional. Only non-required fields accept `null`.                        |
| `InferWhere<…>`                | Per-field operators that depend on the field type.                                   |
| `InferSort<…>`                 | `"field"`, `"-field"` or an array of them.                                           |
| `InferRegistry<typeof config>` | Collections keyed by slug, including collections added by plugins.                   |

`getQuickben(config)` returns `Quickben<Registry>`: `qb.find("posts", …)` checks the slug, the filter, `select` and `depth`, and types the result. `select: ["title"]` narrows documents to `{ id, title }`. `depth: 1` types relations as `string | RelatedDoc`.

Fields that plugins add with `definePlugin({ addFields })` are inferred. Fields added inside `extendCollections` exist at runtime only.

### Validation

- Core builds a Zod 4 schema per collection for create and for update. Unknown keys are rejected.
- Field `validate(value, { operation, data, original, user })` runs after the schema, for values that are not `null`. It returns `true` or an error message.
- Related ids must exist and be readable by the user (`overrideAccess`: exist). Ids an update keeps from the stored document are not checked again. Core checks them with one query per related collection.
- Unique values are enforced by the adapter, which throws `ConflictError`.
- Errors are `ValidationError` with `issues: { path, message }[]`.

### Query model

```ts
qb.find(
  "posts",
  {
    where: { or: [{ status: { eq: "draft" } }, { views: { gte: 10 } }] },
    sort: ["-publishedAt", "title"],
    limit: 20,
    page: 2, // or: cursor: previous.nextCursor
    select: ["title", "status"],
    depth: 1,
  },
  { user },
);
```

| Operator                            | Fields                                                 | Matches `null`?      |
| ----------------------------------- | ------------------------------------------------------ | -------------------- |
| `eq`, `in`                          | single-value fields except `json`                      | no                   |
| `ne`, `notIn`                       | single-value fields except `json`                      | yes                  |
| `lt`, `lte`, `gt`, `gte`            | text, number, date, datetime, timestamps               | no                   |
| `contains`, `startsWith`            | text-like (case-insensitive)                           | no                   |
| `exists`                            | all                                                    | `exists: false` does |
| `contains`, `in`, `notIn`, `exists` | `many` fields: has value, has any, has none, not empty | —                    |

- Keys in one object are combined with AND. `and: []` matches all, `or: []` matches nothing.
- `contains` and `startsWith` ignore case for ASCII letters only on SQLite (`LIKE`). The contract suite marks the non-ASCII test as expected to fail there (`asciiCaseOnly`).
- Sort: default `-createdAt`. Core always appends `id` (same direction as the last key), so the order is total. Nulls sort last ascending and first descending. Text order follows the store's collation.
- Page mode (`limit` + `page`, default limit 20) returns `totalDocs` and `totalPages`. Cursor mode (`cursor`) skips the count; `page`, `totalDocs` and `totalPages` are `null`. Both return `hasNextPage` and `nextCursor`.
- Cursors are keyset positions encoded by core. Core turns a cursor into a plain `where` filter, so adapters do not implement cursors. A cursor only works with the sort it was made for.
- Core validates every filter against the collection and normalizes it to a `WhereNode` tree before an adapter sees it. `matchesWhere(doc, node)` is the reference implementation.

### Database adapter contract

```ts
interface DatabaseAdapter<TRaw = unknown> {
  readonly name: string;
  readonly raw: TRaw; // native client for custom queries
  init(schema: DatabaseSchema): Promise<void>;
  find(args: FindArgs): Promise<DocumentData[]>; // where, sort, limit, offset, select
  findOne(args): Promise<DocumentData | null>;
  count(args): Promise<number>;
  create(args): Promise<DocumentData>;
  update(args): Promise<DocumentData | null>;
  delete(args): Promise<boolean>;
  transaction<T>(fn: (tx: DatabaseAdapter<TRaw>) => Promise<T>): Promise<T>;
  close?(): Promise<void>;
}
```

- Ids are strings. Core generates UUIDv7 ids when the input has none (custom ids are kept), so generated ids from one process sort by creation time in every store.
- No joins. Relations are stored as ids; core loads related documents (`depth` 0–3, one query per related collection and level). Missing or unreadable related documents stay ids.
- Adapters return values as core wrote them. Dates are ISO strings.
- Adapters throw `ConflictError` for taken unique values or ids. `null` never conflicts.
- `transaction(fn)` gives `fn` an adapter bound to the transaction. Calling `transaction` on it joins the same transaction.
- `@quickben/adapter-tests` exports `runAdapterContractTests(createAdapter)`. Every adapter runs it.

### Local API

```ts
const qb = await getQuickben(config); // cached per config object, on globalThis
await qb.find(slug, query, ctx);
await qb.findById(slug, id, { depth, select }, ctx);
await qb.count(slug, { where }, ctx);
await qb.create(slug, data, ctx);
await qb.update(slug, id, data, ctx);
await qb.delete(slug, id, ctx);
await qb.transaction(async (tx) => {
  /* tx has the same methods */
});
await qb.readFile(slug, id, field, ctx); // { file, body, size }
qb.collections.posts; // collection metadata
qb.db.raw; // native client
```

`ctx` is `{ user, req?, overrideAccess?, preserveTimestamps? }`, is required and is always the last argument (never merged with query options). `createQuickben(config)` calls `db.init(schema)`, then each plugin's `onInit`. `getQuickben` drops a failed instance so the next call retries.

Writes (`create`, `update`, `delete`) run in one transaction together with their hooks. If a hook throws, nothing is written. After the outermost transaction commits, queued `afterCommit` hooks run in write order with a `qb` outside the transaction. Their errors are logged. A rollback drops them. The write call resolves after them.

`qb.withTransaction(db)` builds the local API over an adapter bound to a transaction the host opened (`adapter.fromTransaction(tx)` in db-drizzle). Writes join that transaction. The host settles it and then calls `committed()` (runs the queued `afterCommit` hooks) or `rolledBack()` (removes stored files).

**Imports:** with `overrideAccess: true` and `preserveTimestamps: true`, `create` and `update` take `createdAt` and `updatedAt` (a `Date` or ISO string; no offset means UTC) from the input. Missing ones are set as usual; on create, `updatedAt` defaults to `createdAt`. Without both flags the keys are rejected as unknown.

**create:** access → defaults → `beforeValidate` → validation → related ids → `beforeChange` → access filter on the new document → write → `afterChange` → `afterRead`.

**update:** load (needs read access; unreadable = `NOT_FOUND`) → access (filter must match the stored document) → `beforeValidate` → validation → related ids → `beforeChange` → access filter on the updated document → write → `afterChange` → `afterRead`.

**delete:** load (needs read access; unreadable = `NOT_FOUND`) → access (filter must match) → `beforeDelete` → delete → `afterDelete` → `afterRead`. Documents that reference the deleted one keep its id.

**files:** uploads are stored after related ids and before `beforeChange` (see [Files and storage](#files-and-storage)).

**reads:** access filter AND query → adapter → relations → `afterRead` → remove unreadable fields → `select`. When a collection has `afterRead` hooks, core loads full documents and applies `select` after the hooks.

### Files and storage

```ts
interface StorageAdapter {
  readonly name: string;
  put(key, bytes, { contentType? }): Promise<void>;
  get(key): Promise<StorageObject | null>; // stream body
  getBytes(key): Promise<Uint8Array | null>;
  head(key): Promise<StorageObjectInfo | null>;
  delete(key): Promise<void>;
  signedUrl?(key, { expiresIn?, downloadName? }): Promise<string>;
}
```

- `defineConfig({ storage })` is the default; a field's `storage` wins. Without one, an upload throws `ConfigError`.
- Keys are relative paths (`<collection>/<field>/<uuidv7><ext>` for file fields). `assertStorageKey` rejects absolute paths, `\`, control characters and empty, `.` or `..` segments. Every adapter calls it.
- Input of a file field: a `Blob`, `{ name, bytes }`, the stored reference (left out of the write, so it keeps its stored metadata and never overwrites a newer file), or `null`. Another reference needs `overrideAccess`.
- Checks: size, empty, type from the first bytes (`detectMime`: PDF, PNG, JPEG, GIF, WebP, AVIF, woff, woff2, else `text/plain` for UTF-8 text, else `application/octet-stream`), `accept`, `validate` (on the reference). Every upload of a write is checked before any is stored.
- Cleanup: the old object of a replaced or cleared file, and every file of a deleted document, is removed after the outermost commit. Objects stored by writes of a transaction are removed when the outermost transaction rolls back. A write that fails inside a transaction that still commits keeps its objects. Removal errors are logged.
- `qb.readFile` reads the document with `select: [field]`, so document and field read access apply.
- Adapters: `memoryStorage()` (core), `@quickben/storage-local`, `@quickben/storage-gcs`, `@quickben/storage-s3` (SDKs as optional peers). `@quickben/adapter-tests` exports `runStorageContractTests`.

### Email

```ts
interface EmailAdapter {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailResult>; // never throws for provider or network errors
}
type EmailResult =
  | { status: "sent"; provider; id: string | null }
  | { status: "not_configured"; provider; detail }
  | { status: "failed"; provider; detail; retryable; statusCode? };
```

- `defineConfig({ email })` is read back as `qb.config.email`. Core does not send email itself.
- `prepareEmail` checks addresses, subject, body, headers, idempotency key and tags before any request. No sender gives `not_configured`; an invalid message gives `failed` with `retryable: false`.
- `sendEmailRequest` adds a timeout (default 10 s), turns network errors and timeouts into retryable failures, and removes the API key from `detail`.
- `apiKey` is a string or a getter called on each send. Empty means `not_configured`.
- Adapters: `memoryEmail()` and `disabledEmail()` (core), `@quickben/email-resend` (`Idempotency-Key` header), `@quickben/email-sendgrid` (key in `custom_args.idempotency_key`, no provider deduplication). Both use `fetch`, no SDK. `@quickben/adapter-tests` exports `runEmailContractTests`.
- Redirecting or filtering recipients is app code: wrap the adapter.

### Access

| Operation | Rule returns `true` | Rule returns a filter                                                        |
| --------- | ------------------- | ---------------------------------------------------------------------------- |
| `read`    | all documents       | AND-ed with the query. `findById` of a filtered-out document is `NOT_FOUND`. |
| `create`  | allowed             | The new document (after hooks) must match.                                   |
| `update`  | allowed             | The stored document and the updated document must match.                     |
| `delete`  | allowed             | The stored document must match.                                              |

`false` throws `UnauthorizedError` without a user and `ForbiddenError` with one. A missing rule allows authenticated users only. Rules receive `{ user, req, ctx, qb, operation, id, data }`. `ctx` is the whole request context, including keys added by plugins. `qb` is the local API bound to the current transaction; it is `undefined` when UI code calls `checkAccess` itself.

**Field access:** `access: { read, create, update }` on a field. Same arguments as collection rules; returns a boolean; a missing rule allows. `read: false` removes the field from documents (after `afterRead`, also populated documents) and from `select`; `where` and `sort` on it throw `ValidationError` like an unknown field. `create` or `update: false` makes input that sets the field throw `ForbiddenError` with `fields` (the paths). Defaults and hooks may still set it. `overrideAccess` skips field rules. `checkFieldAccess(collection, operation, ctx)` returns the denied field names.

`checkAccess(collection, operation, ctx)` evaluates a rule without touching data and returns `true`, `false` or a normalized filter. The HTTP layer and the admin use it to decide what to show.

### Hooks

Arrays per stage, run in order. Each gets `{ user, req, ctx, qb, collection }` plus stage data. `qb` is bound to the current transaction.

| Hook             | Extra arguments                                              | Return                     |
| ---------------- | ------------------------------------------------------------ | -------------------------- |
| `beforeValidate` | `operation`, `data` (not validated), `original`              | new data or nothing        |
| `beforeChange`   | `operation`, `data` (validated), `original`                  | new data or nothing        |
| `afterChange`    | `operation`, `doc`, `original`                               | nothing                    |
| `afterRead`      | `doc`                                                        | new document or nothing    |
| `beforeDelete`   | `id`, `doc`                                                  | nothing; throw to cancel   |
| `afterDelete`    | `id`, `doc`                                                  | nothing                    |
| `afterCommit`    | `operation`, `doc`, `original`; `qb` outside the transaction | nothing; errors are logged |

### Plugins and modules

A plugin is `(config: PluginConfig) => PluginConfig`. `defineConfig` applies plugins in the order listed, then validates the result (unique slugs, known relation targets, known module collections).

```ts
const audit = definePlugin({
  name: "audit",
  collections: [auditLog], // added first; typed in the registry
  addFields: { posts: { reviewedBy: fields.text() } }, // then fields on existing collections; typed
  extendCollections: (cs) => cs.map((c) => extendCollection(c, { hooks: { afterChange: [log] } })),
  modules: [{ key: "audit", label: "Audit", collections: ["audit-log"] }],
  onInit: async (qb) => {}, // after the database is ready
});
```

- `definePlugin` throws if the same plugin is applied twice. `addFields` throws for an unknown slug.
- Registry types: `Plugin<Added, Extends>` carries added collections and added fields (keyed by slug) at type level; `defineConfig` merges them into the registry.
- `extendCollection(collection, { fields, hooks })` returns a copy; new hooks run after existing ones.
- `pluginState<T>(id)` keeps per-config plugin state in a `WeakMap` on `globalThis` (key `Symbol.for("quickben.plugin-state.<id>")`). A dev hot reload that re-runs the plugin module still finds the state of the cached instance. The tenancy, templates, doc-reader and connections plugins use it.
- **Modules** (`{ key, label, collections, nav }`) group collections into feature areas. They are carried in `config.modules` for the admin sidebar and for tenancy entitlements.

### Auth

```ts
interface AuthAdapter {
  getUser(req: Request): Promise<QuickbenUser | null>;
}
interface QuickbenUser {
  id: string;
  email?: string;
  emailVerified?: boolean; // false: features that trust the email refuse it
  roles?: string[];
}
```

Extend `QuickbenUser` with declaration merging. Auth adapters should set `emailVerified`; `false` stops email-based features such as accepting tenancy invitations by email. `customAuth({ getUser })` wraps one function (it may return `undefined`). `chainAuth(...adapters)` tries adapters in order: the first user wins; `null` or `UnauthorizedError` moves to the next; other errors are thrown. `devAuth()` reads the user from the `x-quickben-user` header or the `QUICKBEN_DEV_USER` variable (an id or JSON). It throws when `NODE_ENV` is `production` unless `allowInProduction: true`. Core stores no passwords. `@quickben/auth-firebase` (Firebase session cookies, or the host's own session through `session: { read(req) → uid }`, plus Bearer ID tokens) and `@quickben/auth-better-auth` (Better Auth sessions, organization bridge to tenancy) are adapters for real auth. `@quickben/auth-session` is for apps that verify credentials themselves: `createSession` after the app's own check, `sessionAuth` reads the cookie (only the token's SHA-256 is stored; idle and absolute expiry), plus login challenges and TOTP with per-key replay refusal.

### Errors

All errors extend `QuickbenError` with a stable `code` and a suggested HTTP `status`: `VALIDATION` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `CONFIG` 500.

### Endpoints

```ts
const startPurchase = defineEndpoint({
  method: "POST",
  path: "/purchases/:id/start",
  version: 1, // mounted at /v1/purchases/:id/start
  input: { params: z.object({ id: z.string() }), body: z.object({ amount: z.number() }) },
  output: { 200: z.object({ id: z.string() }), 409: z.object({ reason: z.string() }) },
  access: ({ user }) => user !== null,
  transactional: true,
  handler: async ({ input, qb, ctx, user, req }) => reply(200, { id: input.params.id }),
});
defineConfig({ …, endpoints: [startPurchase] }); // plugins: definePlugin({ endpoints })
```

- Types: `input` is the output of the Zod schemas (params default to the `:name` segments as strings, query to `Record<string, string | string[]>`, body to `undefined`). The handler result must match `output` (per status for a status map). `endpointFactory<Registry>()` types `qb`.
- Config checks: valid method and path (`/seg/:param`), positive integer `version`, valid `deprecated` / `sunset` dates, no `GET` body, unique method + mounted path (parameter names ignored). Unversioned paths cannot start with `_`, `:` or `vN`. No mounted path may start with a collection slug.
- Execution: `handleEndpointRequest(config, request, { basePath, csrf, maxBodyBytes, validateOutput })` in `@quickben/core/http` returns `Response | null` (`null` = no path matched; a matched path with another method is `405`). Steps: match (static segments win) → `auth.getUser` → CSRF on unsafe methods for authenticated requests carrying cookies → access (default: authenticated users) → validate params, query, JSON body (`400 VALIDATION`, paths like `body.amount`; body limit 1 MB) → handler (in `qb.transaction` with `transactional`; afterCommit hooks run after it) → output validation unless `NODE_ENV` is `production` (or `validateOutput`), a mismatch is a logged `500 INTERNAL` and rolls the transaction back. Output schemas only check: the result is sent unchanged, so handlers return the schema's output type. `HEAD` runs the `GET` endpoint without a body. `basePath: "/"` mounts at the root.
- Results: a value (200, `undefined` = 204), `reply(status, body, headers)` or a plain `{ status, body, headers }`, or a `Response` (sent as is).
- `deprecated: true | date` sets `Deprecation` (`true` or `@<unix seconds>`), `sunset` sets `Sunset` (HTTP date), also on errors.
- `@quickben/core/http` also holds the HTTP helpers that `@quickben/next` re-exports: `HttpError`, `errorResponse`, `json`, `assertSameOrigin`, `readBytes`.
- Unversioned endpoints are not a stable contract; external clients use versioned ones.

### OpenAPI (`@quickben/openapi`)

`generateOpenApi(config, { info, servers, basePath, include, securitySchemes, security, maxLimit })` returns an OpenAPI 3.1 document. It is a separate package so core keeps Zod as its only dependency.

| Input                                     | Output                                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint schemas                          | `z.toJSONSchema`: params and query as parameters (request form), body, responses per status (response form).                                       |
| `.meta({ id })`                           | `components/schemas/<id>`, plus `<id>Input` when the request form differs. Same id with other content throws.                                      |
| Endpoint options                          | `operationId` (default from method and path), `summary`, `description`, `tags`, `deprecated`, `x-deprecated-at`, `x-sunset`, `x-quickben-version`. |
| `access`                                  | `true`: `security: [{}, …]` (optional). Else `401` and `403`.                                                                                      |
| Collections with `api: { openapi: true }` | CRUD and file routes; `<One>`, `<One>CreateInput`, `<One>UpdateInput`, `<One>Where`, `<One>List` schemas from fields.                              |
| `auth.securitySchemes`                    | `components/securitySchemes` and top-level `security` (any one scheme).                                                                            |

- Errors are `components/responses` (`ValidationError`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `PayloadTooLarge`, `UnsupportedMediaType`, `InternalError`) with the `Error` schema. A status the endpoint declares wins.
- Field mapping: text types → `string` (`email`, `uri` formats, lengths), `number` → `number`/`integer` with bounds, `date`/`datetime` → `date`/`date-time` strings, `select` → `enum`, `relation` → id (or the related schema with `depth`), `json` → its Zod schema or any, `file` → `FileRef`. Optional fields are nullable; fields with a read rule are not required.
- Deterministic: keys sorted by code point, except `properties` (field order). `stringifyOpenApi` adds the final newline.
- `diffOpenApi(base, head)` matches operations by method and path (parameter names ignored). Requests must accept what they accepted; responses must not return what they did not. A new version of a route (`/v2/x` next to `/v1/x`) is compared with the latest older one and its breaking changes are `allowed: "version"`. Removing a deprecated operation after `x-sunset` is `allowed: "sunset"`. `breaking` counts the rest.
- `createOpenApiHandler(config, { serve, access, … })` answers `GET <basePath>/openapi.json` (default access: authenticated users). `createRouteHandlers(config, { openapi })` calls it first.
- CLI `quickben-openapi`: `generate --config --out [--check]` (exit 1 when stale), `diff <base> <head> [--json]` (exit 1 on breaking changes), exit 2 on usage errors. Configs load with the app's `tsx` when present, else Node's type stripping.
- CI: the playground commits `openapi.json`; the `OpenAPI contract` job runs `openapi:check` and diffs against `trunk` (skipped with the `api-breaking` label).

### Drizzle adapter (`@quickben/db-drizzle`)

```ts
import { drizzleAdapter } from "@quickben/db-drizzle/postgres"; // or /pglite, /sqlite

drizzleAdapter({ url }); // node-postgres
drizzleAdapter({ dataDir }); // /pglite: in memory without dataDir
drizzleAdapter({ url }); // /sqlite: libSQL; :memory: by default
```

- One entry point per dialect, so a bundler resolves only the driver the app imports. The main entry has the types and schema tools.

- `init` builds one Drizzle table per collection (table = slug, column = field name). `push` creates missing tables, columns and indexes; it is on by default for in-memory databases.
- `quickben-drizzle generate` (or `generateDrizzleSchema(config, { out })`) writes the same tables as a TypeScript schema file for drizzle-kit migrations.
- `quickben-drizzle sql` (or `generateSql`) prints the same tables as SQL DDL, or as Prisma models with `--format prisma`, for apps whose own tool owns the DDL. `sql --diff --url` prints only what a database is missing.
- `verify: true | "warn"` checks in `init` that every table, column, type, nullability, primary key, unique index and index exists (extra ones are allowed). `quickben-drizzle verify --url` runs the same check for CI. `adapter.checkSchema()` returns `{ issues, statements }`.
- `schema` (Postgres, PGlite) puts the tables in a Postgres schema. Push, generate, sql and verify use it.
- `integerColumns: "bigint" | "integer"` (default `bigint`) sets the Postgres type of integer fields. The column kind `integer32` maps to `integer` / Prisma `Int`. Push, verify, generate, sql and the CLI (`--integer-columns`) use it.
- `fromTransaction(tx)` returns an adapter on a Drizzle transaction the host opened; its `transaction()` joins it. Use it with `qb.withTransaction`.
- `raw` is `{ dialect, db, tables, table(slug) }`. Inside a transaction `db` is the Drizzle transaction.
- Postgres stores datetimes as `timestamp(3) with time zone` and `many` fields as `text[]`. SQLite stores datetimes as ISO text and `many` fields as JSON arrays.
- PGlite and local SQLite have one connection, so operations run one at a time.

## Next.js integration

```ts
// app/api/[...quickben]/route.ts
export const { GET, POST, PATCH, PUT, DELETE } = createRouteHandlers(config);

// app/admin/[[...segments]]/page.tsx
async function serverFunction(request: AdminRequest) {
  "use server";
  return handleAdminRequest(config, request);
}
export default createAdminPage(config, { serverFunction }); // async server component
```

### `@quickben/next`

- Route handlers: custom endpoints first (`handleEndpointRequest`; `PUT` serves only endpoints), then `GET /_meta`, `GET|POST /:collection`, `GET|PATCH|DELETE /:collection/:id`, `GET /:collection/:id/:field` (file download). They take plain `Request` objects, so tests call them directly.
- Query string: `where` is JSON; `sort` and `select` are comma-separated; `limit` (≤ `maxLimit`, default 100), `page`, `cursor`, `depth`. Unknown parameters are rejected.
- Bodies: JSON objects, at most `maxBodyBytes` (default 1 MB), or `multipart/form-data` with a `_payload` JSON part and one file part per file field, at most `maxUploadBytes` (default 10 MB); `id`, `createdAt`, `updatedAt` are removed.
- Downloads stream `qb.readFile` with the stored type, `Content-Disposition` (`inline` for images, PDFs and text, else or with `?download` `attachment`), `nosniff`, a `sandbox` CSP (not for PDFs) and an `ETag` (`304` on match). No redirects.
- Errors: `{ error: { code, message, details } }` with the status of the error. `details` is `{ issues }` for `VALIDATION`, `{ field }` for `CONFLICT` and `{ fields }` for `FORBIDDEN` from field rules.
- `GET /_meta` leaves out unreadable fields and gives each field `access: { create, update }`. HTTP-only codes: `METHOD_NOT_ALLOWED` 405, `PAYLOAD_TOO_LARGE` 413, `UNSUPPORTED_MEDIA_TYPE` 415, `INTERNAL` 500 (message hidden, error logged; also for 5xx Quickben errors such as `CONFIG`).
- CSRF: `POST`, `PATCH` and `DELETE` require a same-origin `Origin` (or a trusted one) when the browser sends one, and reject `Sec-Fetch-Site: cross-site`.
- Server helpers: `getRequestContext` / `getUser` resolve the user from `next/headers` (imported as `next/headers.js` and `next/server.js`, so the built package also loads in plain Node ESM; a test checks this), `singleton(key, create)` keeps database clients per process. No `next.config` wrapper.

### `@quickben/admin`

- `createAdminPage(config, options)` returns one async server component that renders the shell, dashboard, list, create and edit views and custom pages. Data is loaded on the server with the local API and the current user.
- Writes and relation searches go through one server function (`AdminRequest` → `AdminResult`). It must be defined in the app's page file so Next.js can load the config when it runs; the built-in fallback only works after the page module has loaded in the process.
- Field access: unreadable fields are not in lists, filters or forms. Fields the user cannot set are disabled and not submitted. `datetime-local` inputs use the admin time zone (`admin.timeZone`, then the config `timeZone`).
- Client components: form (submit, errors, focus), relation picker, JSON editor, file input (size check, image and PDF preview, remove checkbox), delete confirmation, toast. File links use `apiBasePath` (default `/api`). Everything else is server-rendered.
- Extensions: `components` (custom field inputs, chosen by `admin.component`), `views` (per collection), `pages`, `nav`, `sidebar` (components at the top of the sidebar), and `extensions` from plugins.
- Styles: Tailwind v4 with the `qb:` prefix, compiled into `@quickben/admin/styles.css`; base styles only inside `.qb-root`, in `@layer base`. Utilities are unlayered, so unlayered app resets do not override them.
- Theme tokens: colors, radius, fonts and the focus ring come only from public `--qb-*` custom properties on `.qb-root` (`--qb-surface`, `--qb-surface-muted`, `--qb-text`, `--qb-text-muted`, `--qb-border`, `--qb-accent`, `--qb-accent-text`, `--qb-danger`, `--qb-danger-text`, `--qb-success`, `--qb-warning`, `--qb-info`, `--qb-focus-ring`, `--qb-radius`, `--qb-font-sans`, `--qb-font-mono`) and layout (`--qb-card-radius`, `--qb-card-padding`, `--qb-title-size`, `--qb-title-weight`, `--qb-heading-size`, `--qb-heading-weight`, `--qb-table-row-height`, read by `.qb-card`, `.qb-card-padding`, `.qb-page-title`, `.qb-heading`, `.qb-table-scroll`). Defaults use `light-dark()`; `.qb-root` inherits `color-scheme`. Semantic utilities (`qb:bg-surface`, `qb:text-fg-muted`, `qb:bg-danger-soft`, …) read them and are all compiled, so plugins use them too. Plugin CSS (`qbt:` in templates) reads the same tokens.
- i18n (`@quickben/admin/i18n`): `defineMessages(namespace, { en, es })` makes a typed bundle; other locales must have every English key (type check and `missingMessages`). The admin ships `admin` (en, es); plugins ship their own namespace and register it with `catalogs`. Locale: `createAdminPage` options, then `admin.locale` (string or `(req) => tag`), then `en`; fallback `es-CL` → `es` → `en`. Overrides in `admin.messages` by locale and full key. `AdminI18n` (in `PageProps` with `serverFunction`, `ViewProps`, `SidebarProps`; `useAdminI18n()` in client components) formats plurals with `Intl.PluralRules` and dates, numbers, lists and relative times with `Intl`. Core labels (`labels`, field `label`/`description`, module and nav labels, `admin.title`) are `LocalizedText`: a string or a per-locale record; `getMeta(qb, ctx, { locale })` resolves them. An ESLint rule (`uiFiles` in the shared config) rejects English literals in admin UI files.
- Embedded mode: `chrome: "none"` renders only the page inside `.qb-root`, for a host layout at any `basePath`. `getAdminNav(config, options, { pathname })` returns the nav model (dashboard, groups, links with `active`) and `page` (title and breadcrumb of `pathname`, resolved like the page route); `getAdminLocale` and `getAdminI18n` serve host layouts. `pageTitle: "none"` sets `data-qb-page-title="none"` on `.qb-root`, and CSS hides `.qb-page-title` and `.qb-page-crumbs` in admin and plugin pages.
- Tables: `Table` wraps the table in `.qb-table-scroll` (`contain: inline-size`, `position: relative`, `overflow-x: auto`), so it scrolls in its own box and never widens a grid, flex item or the page.
- Row editor: `jsonRowColumns` (core) turns a Zod list-of-objects schema into columns via JSON Schema; `/_meta` exposes them as `FieldMeta.rows` (cached per schema). `RowsEditor` (client) keeps rows in state and submits one hidden input with JSON text, so form parsing is unchanged. `issuesToErrors(…, { nested })` keeps issue paths like `models.0.id` for the cells.
- Dashboard: no collection cards and no visible collections in the config → "nothing set up yet"; collections the user cannot read → "no access".
- Plugin list pages reuse `ListToolbar` (`@quickben/admin/ui`), the same `GET` form as the list view, and filter in memory.
- Cache Components: `createAdminPage` renders its content inside `<Suspense>`. `generateAdminMetadata(config)` gives the page title (`admin.meta`).
- Build: tsdown `unbundle` keeps one file per module so `"use client"` / `"use server"` directives stay at the top of the published files.

### `@quickben/plugin-tenancy`

- `tenancy({ scope })` adds `organizations` and `memberships` (invitations are memberships with status `invited`), and an `organization` relation (required, indexed, optional in create input) to each scoped collection via `addFields`.
- Scoped access: the collection's rule AND `{ organization: { eq: active } }`; creates get the active organization; documents cannot move (platform staff with no organization selected can move them). Relations can only point to documents of the active organization. Members of a suspended organization can read it and its memberships, nothing else. Reads need the `read` capability, writes `write`; collections in a module need the module.
- Active organization: `ctx.organizationId`, then `activeOrganization(req)` (e.g. `organizationFromPath("/t/:organization")`), then a header, then a cookie (`Secure` only on https), then the user's only membership; verified against active memberships. `pathnameHeaders` in `@quickben/next` passes the page path to server components through `proxy.ts`. Platform staff (`isPlatformAdmin`) see all organizations or act in one. `OrganizationError` (403) carries a `reason`.
- Roles are data: capabilities per role, ranked by order. Membership hooks enforce the guard rails (`TenancyRuleError` with a `rule`): last active owner, no self-demotion for owners and admins, no managing higher roles, and the host's `canManageMember` (`cannot-manage`). They apply to user actions: `overrideAccess` skips them unless `ctx.skipGuards` is `false`; `skipGuards: true` has no effect without explicit `overrideAccess: true`. Invitations by email need `emailVerified` not `false`.
- Membership modules: `["*"]` grants every module; `[]` grants every module with `emptyModules: "all"` (default) and none with `"none"`. `migrateEmptyModules(qb)` rewrites `[]` to `["*"]` before a switch.
- `memberHooks` (`onInvite`, `onAccept`, `onRoleChange`, `onStatusChange`, `onUpdate`, `onRemove`) run inside the helpers, after the write and in its transaction; a throw undoes it. `MemberHookError` carries a message for the admin, passed through a short-lived cookie.
- Helpers over the local API: `resolveTenant`, `inviteMember`, `acceptInvitation`, `updateMembership`, `removeMember`, `canManageMember`, `listMyOrganizations`, `listMyInvitations`, `switchOrganization` (returns the cookie), `canUseModule`, `moduleAccess`, `hasCapability`.
- Statuses are data (`statuses`): each has an access level (`full`, `limited`, `none`) for members and for platform staff. Organization modules are keys or `{ key, expiresAt, source }` in the same JSON field; expired ones count as disabled when the tenant is resolved, so no extra query. `onOrganizationDelete`: `restrict` (default, `TenancyRuleError` `not-empty`) or `cascade` (local API deletes in the same transaction).
- `@quickben/plugin-tenancy/admin`: `tenancyAdmin(config, { sections })` is an admin extension with an organization switcher, a Members page and an Organization settings page with extra tabs. Fields added to `organizations` and `memberships` render with `@quickben/admin/forms` and field access. `createOrganizationSwitcher(config)` is the switcher alone, for host layouts. `organizationHref` sends the switcher to a host URL that names the organization. Server actions use a registry keyed by base path, like the admin's default server function. They redirect with `?toast=` / `?error=` codes that the pages map to fixed messages.

### `@quickben/plugin-templates`

- `templates({ kinds })` adds `brands`, `document-templates` and `document-template-versions`. Kinds are data: `defineTemplateKind({ kind, label, catalog, baseTemplate })`; the catalog lists the variables a kind can print, with types and sample values.
- Content is TipTap JSON. `validateContent` reports issues with node paths; conditions use a small parsed language (no eval) over own properties of the data.
- Versions: one draft and one published version per kind (unique `slot`), published versions immutable, publishing refuses content with issues. Helpers: `saveDraft`, `publishTemplate`, `discardDraft`, `archiveTemplate`, `restoreVersion`.
- `renderTemplate` returns the body HTML, a letterhead page and a preview page. `renderPdf` passes them to a `PdfRenderer`; `@quickben/plugin-templates/chromium` draws the letterhead over every page with pdf-lib. `playwright-core`, `pdf-lib` and `@tiptap/*` are optional peers.
- With tenancy, add `TEMPLATE_COLLECTIONS` to the scope: one brand and set of templates per organization.
- The brand logo is the `logoFile` file field (option `storage`, default the config `storage`). Without storage the brand form keeps the old `data:` URL `logo`. `migrateBrandLogos(qb)` moves old logos.
- `@quickben/plugin-templates/admin`: Templates list, editor (TipTap, lazy-loaded) with variable panel, live preview and publishing, and a Brand page. Its CSS uses its own `qbt:` prefix.

### `@quickben/plugin-support`

- `support(options)` adds `support-incidents`, `support-causes`, `support-events` and `support-actions`, hidden from the generic admin and closed to the REST CRUD. The endpoints under `/support` are the only way in for users, and `canUse` guards all of them.
- The app describes its processes with `defineProcess`: steps, starting causes and detectors. A detector reads the app's own tables and returns observations; it never writes. `watch` builds one from `load`, `owner`, `signal` and `who`.
- One open incident per process, cause and subject: a unique `openKey`, empty when the incident closes. Repeated or simultaneous runs of `runSupport` cannot duplicate it, and need no transaction shared with the app's database.
- Every change locks the incident, compares and raises its `revision`, and writes its events in the same transaction, with unique event keys. A conflict reads again and repeats.
- Messages: an action row with a unique request key is saved before the provider is called. A repeated request returns the first result, and is refused when its content is another one. An action whose result is not known is closed as `failed` with a mark, and is never sent again on its own. A group message carries the number of recipients the person confirmed, and repeating it records only the ones that are missing. An incident does not close while a message of it leaves.
- Message bodies are a closed JSON document (Zod). The server builds the HTML and the plain text from it; no HTML comes from the client. Links are `http(s)`, `mailto` or `tel`.
- The images of the emails are files of `@quickben/plugin-files`, an optional peer, with the rule `support-image`. `GET /support/images/:id` is public and serves only that kind.
- With `inbox`, an incident gets a random `replyCode` with its first email, unique and permanent, and its emails have `case-<code>@<domain>` as `Reply-To`. `POST /support/inbound` is public: `inbox.read` checks the signature of the provider. An email is an event with a unique `source`, the code and a hash of its `Message-ID`, so it is saved once. An error leaves nothing saved, and the provider delivers it again. A worker thread reads the emails, one at a time. When it fails, or needs too much time or memory, the team gets the sender and the subject. Only text is kept. Its files are private, with the rule `support-attachment`.
- Deadlines count in minutes, over `workingHours` when it is set. Causes are merged, not deleted: old codes point to the cause that stays.
- `eraseSubject` clears free text, addresses, stored messages with the images nothing else uses, and drafts, and keeps the facts marked `anonymous`, so the figures of each cause do not change.
- `@quickben/plugin-support/admin`: `supportAdmin()` is one admin page that renders `SupportConsole`, a client component that apps can also mount in their own layout. It routes with `history.pushState` under `basePath` and reads the endpoints with SWR.

### `@quickben/plugin-files`

- Adds `files` and `file_copies`, closed to every user. The app checks access and calls `getFiles(qb)`.
- A copy row is written before its object and deleted after it. `dueAt` ends the lease of a transfer or delete, or is the date of the next attempt.
- `DatabaseAdapter` has no conditional update. A call takes a copy row by deleting it and creating its replacement in one transaction; the other call gets `NotFoundError`.
- `run` marks missing originals and deletes a file only in a later run. It changes nothing in a store with too many missing originals.

### `@quickben/plugin-doc-reader`

- `docReader(options)` adds `doc-types` (one row per version, `draft` or `published`), `doc-samples`, `doc-test-runs`, `doc-jobs`, `doc-usage` and `doc-quotas`, all hidden from the generic admin.
- A document type is JSON validated with Zod: fields (`text`, `date`, `number`, `email`, `phone`, with `transform` and `pattern`), parameters, classification hints and a pipeline. Steps run in order; per field the first value at the threshold wins; the run stops once the `stopWhen` fields are read. A skip hook drops paid steps over budget.
- Extractors: `text-layer` (unpdf text, regex templates or reader functions, boxes from text runs) and `vision-llm` (AI SDK `generateText` + `Output.object`; no nullable or union types in the answer schema). Models come from `resolveModel(connectionId, modelId, qb)`; `/connections` exports `connectionModels()`, backed by `@quickben/plugin-connections/ai`. Cost is computed from the model's prices.
- `readDocument(qb, input, ctx)` checks the file by its first bytes (core `sniffMime`), stores it in the plugin's `files` storage adapter (default: the config `storage`; a deprecated `FileStore` still works), creates a job and queues it through a `JobRunner` (`inProcessRunner` by default, `bullmqRunner` in `/bullmq`). A run claims a job by queue version, so cancelled or retried jobs keep the newer state.
- Studio rules: one draft per type, published versions never change, publishing needs a finished test run of the draft's current revision.
- `@quickben/plugin-doc-reader/admin`: `docReaderAdmin(config)` adds Document types, Readings and Usage pages. Server actions redirect with fixed `?toast=` / `?error=` codes.

### `@quickben/plugin-connections`

- `connections({ modelSchema: (base) => base.extend({ … }) })` replaces the model entry schema of the built-in LLM providers. The connection form validates and keeps the extra keys, and `resolveLanguageModel` returns them. `ModelOf<typeof plugin>` is the entry type: `resolveLanguageModel<ModelOf<typeof plugin>>(qb, id)`.

## create-quickben

`pnpm create quickben my-app` writes a Next.js app with the two catch-all routes, `lib/db.ts` for the chosen database and `lib/auth.ts` (`devAuth()` in development, anonymous in production).

- Templates are layers in `packages/create-quickben/templates`: `base`, `db/<db>`, `example/<example>`. `package.json` files are merged.
- Templates use `workspace:^` for `@quickben/*`. The build copies them to `dist/templates` with the current versions, so a release installs matching packages.
- `next.config.ts` turns on Cache Components. The pglite layer adds `@electric-sql/pglite` to `serverExternalPackages`.
- Changesets releases `create-quickben` and the public `@quickben/*` packages as one `fixed` group, so their versions always match.
- CI job `create-quickben scaffold` installs a generated app from `pnpm pack` tarballs and runs `next build` and `next start`.

## Quality

- TypeScript strict, no `any` in public types, no circular imports.
- Each package: Vitest unit tests, at least 85 % line coverage (enforced), builds to `dist`.
- CI (`.github/workflows/ci.yml`): format, lint, typecheck, tests with coverage, build on Node 22 and 24.
- SonarCloud (job `SonarCloud` in `ci.yml`, project `vialabs-net_quickben`): it reuses the lcov reports of the Node 24 job, so the tests run once per Node version; the quality gate must pass.
- Changesets for versions. `.github/workflows/release.yml` publishes to npm only when the `NPM_TOKEN` secret exists.
