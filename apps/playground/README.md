# Quickben playground

A Next.js app that uses Quickben end to end. No external services.

```sh
pnpm install
pnpm dev          # builds the packages, then http://localhost:3000
```

| Path         | What                                                   |
| ------------ | ------------------------------------------------------ |
| `/`          | Public page: published posts, read with the local API. |
| `/admin`     | Admin UI.                                              |
| `/embedded`  | Admin pages with `chrome: "none"` in a host layout.    |
| `/api/_meta` | REST API (`/api/posts`, `/api/posts/:id`, …).          |

| File                                 | Purpose                                           |
| ------------------------------------ | ------------------------------------------------- |
| `quickben.config.ts`                 | Collections: authors, tags, posts, settings.      |
| `app/api/[...quickben]/route.ts`     | REST handlers.                                    |
| `app/admin/[[...segments]]/page.tsx` | Admin page and its server function.               |
| `lib/db.ts`                          | Database choice.                                  |
| `lib/auth.ts`                        | `devAuth()` with a role cookie.                   |
| `lib/storage.ts`                     | File storage: `localFileStorage` in `./.uploads`. |

## Database

| `QUICKBEN_DB`      | Storage                                             |
| ------------------ | --------------------------------------------------- |
| `pglite` (default) | PGlite in `./.pglite`. Tables are created on start. |
| `memory`           | In memory. Resets on restart.                       |

An empty database is seeded on start. `pnpm seed` seeds it from the command line, `pnpm db:reset` deletes `./.pglite` and the uploaded files.

## OpenAPI

`openapi.json` documents the custom endpoints (`lib/endpoints.ts`) and the CRUD routes of posts, authors and tags (`api: { openapi: true }`). Signed-in users get it at `/api/openapi.json`.

| Command              | What it does                                   |
| -------------------- | ---------------------------------------------- |
| `pnpm openapi`       | Regenerate `openapi.json`. Commit the result.  |
| `pnpm openapi:check` | Fail when `openapi.json` is stale. CI runs it. |

## Files

The config `storage` is `localFileStorage({ root: "./.uploads" })`. Authors have a `photo` file field: the admin shows a preview and `/api/authors/:id/photo` serves it with the author's read access. The brand logo and the doc reader use the same storage. `pnpm db:reset` deletes `./.uploads` too. `e2e/files.spec.ts` covers uploads.

## Language

Start with `QUICKBEN_LOCALE=es` to show the admin in Spanish. Without it the admin reads the `quickben-locale` cookie, then `Accept-Language`, then uses English. The playground collections have English and Spanish labels. `e2e/i18n.spec.ts` runs only with `QUICKBEN_LOCALE=es`.

## Embedded admin

`/embedded` renders admin pages with `chrome: "none"` inside `app/embedded/layout.tsx`: a host header, a navigation built with `getAdminNav`, and host colors mapped onto the admin theme tokens in `embedded.css`. `e2e/embedded.spec.ts` covers it.

## Document templates

Start with `QUICKBEN_TEMPLATES=1` (or `pnpm dev:templates`) to add `@quickben/plugin-templates` with a demo `invoice` kind. The admin gets Templates and Brand pages under Documents. With `QUICKBEN_TENANCY=1` too, each organization has its own. The e2e tests turn it on unless `QUICKBEN_TEMPLATES=0`.

## Multi-tenancy

Start with `QUICKBEN_TENANCY=1` (or `pnpm dev:tenancy`) to add `@quickben/plugin-tenancy`. Posts, authors and tags then belong to an organization. PGlite data goes to `./.pglite-tenancy`.

| Demo user | Organizations                         |
| --------- | ------------------------------------- |
| admin     | Platform staff: every organization.   |
| editor    | Owner of Acme, admin of Globex.       |
| viewer    | Viewer in Acme.                       |
| anonymous | None. The public page shows an error. |

The admin gets an organization switcher in the sidebar, a Members page and an Organization settings page. `e2e/tenancy.spec.ts` runs only in this mode.

## Document reading

Start with `QUICKBEN_DOC_READER=1` (or `pnpm dev:doc-reader`) to add `@quickben/plugin-doc-reader` with a fake vision model: no API key, no network. The admin gets Document types, Readings and Usage pages. Files go to `./.doc-reader-files`. `e2e/doc-reader.spec.ts` runs only in this mode.

## Support

Start with `QUICKBEN_SUPPORT=1` (or `pnpm dev:support`) to add `@quickben/plugin-support` with a demo bookshop. The admin gets a Support page with open cases and a month of history. The role `admin` leads support and `editor` is an agent. Emails and texts stay in memory. `e2e/support.spec.ts` runs only in this mode.

## Better Auth

Start with `QUICKBEN_AUTH=better-auth` (or `pnpm dev:better-auth`) to sign in with `@quickben/auth-better-auth` instead of the role switcher. Users are stored in SQLite (`node:sqlite`) in `./.better-auth.sqlite`, or in memory with `QUICKBEN_DB=memory`.

| Account              | Password              | Role   |
| -------------------- | --------------------- | ------ |
| `admin@example.com`  | `playground-password` | admin  |
| `editor@example.com` | `playground-password` | editor |
| `viewer@example.com` | `playground-password` | viewer |
| a new account        | your choice           | viewer |

Sign in at `/sign-in`. `e2e/better-auth.spec.ts` runs only in this mode.

## Connections

Start with `QUICKBEN_CONNECTIONS=1` (or `pnpm dev:connections`) to add `@quickben/plugin-connections`. The admin gets an Integrations group with Connections and Credentials. Secrets use `QUICKBEN_MASTER_KEY`, or a fixed demo key when it is unset. `e2e/connections.spec.ts` runs only in this mode; it tests an HTTP API connection against the playground's own `/api/_meta`.

## Roles

Pick a role in the bar at the top. It sets a cookie that the auth adapter turns into a `devAuth` user. Without the cookie you are `admin`.

| Role      | Can                                     |
| --------- | --------------------------------------- |
| admin     | everything, including settings          |
| editor    | create and edit authors, tags and posts |
| viewer    | read                                    |
| anonymous | read published posts, authors and tags  |

`devAuth` trusts the client. Do not deploy this app. A production build (`next start`) refuses requests unless `QUICKBEN_PLAYGROUND_DEMO=1` is set; the e2e tests set it.

## Tests

```sh
pnpm --filter @quickben/playground build
CI=1 pnpm --filter @quickben/playground test:e2e   # Playwright, against `next start`
CI=1 QUICKBEN_TENANCY=1 QUICKBEN_DB=memory pnpm --filter @quickben/playground test:e2e
```

Without `CI` the tests start `next dev` or reuse a server on port 3300.
