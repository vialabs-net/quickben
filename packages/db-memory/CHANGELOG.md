# @quickben/db-memory

## 0.4.16

No changes in this release.

## 0.4.15

No changes in this release.

## 0.4.14

No changes in this release.

## 0.4.13

No changes in this release.

## 0.4.12

No changes in this release.

## 0.4.11

No changes in this release.

## 0.4.10

No changes in this release.

## 0.4.9

No changes in this release.

## 0.4.8

No changes in this release.

## 0.4.7

No changes in this release.

## 0.4.6

No changes in this release.

## 0.4.5

### Patch Changes

- 27ab93a: New package: server sessions, two-step login challenges and TOTP for apps that verify credentials themselves. `createSession` stores only the SHA-256 of the cookie token; `sessionAuth` resolves the session as an `AuthAdapter`. Stores no passwords.
  
  Pass the Quickben config to auth adapters so sessions can initialize on the first request.
  
  Merge concurrent in-memory changes to different fields and report when another transaction already deleted a document.

## 0.4.4

No changes in this release.

## 0.4.3

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

No changes in this release.

## 0.4.0

### Patch Changes

- Updated dependencies [42af925]
  - @quickben/core@0.4.0

## 0.3.1

No changes in this release.

## 0.3.0

### Patch Changes

- Updated dependencies [2aa9bd5]
- Updated dependencies [66c95ed]
- Updated dependencies [102d4f2]
  - @quickben/core@0.3.0

## 0.2.0

### Patch Changes

- @quickben/core@0.2.0

## 0.1.0

### Minor Changes

- e70ef29: First release: collections, fields, type inference, validation, the portable query model, the database adapter contract, the local API with access rules, hooks and plugins, `devAuth`, and the in-memory adapter.
- eb5c707: Access hardening and one API change before 0.1.
  
  - Core: `findById(slug, id, query, ctx)`. The context is no longer merged with `select` and `depth`.
  - Core: relation values must point to documents the user can read (`overrideAccess`: they must exist).
  - Core: an update filter also applies to the updated document, so a document cannot leave the filter.
  - Core: `update` and `delete` of a document the user cannot read throw `NotFoundError`.
  - Core: cursor values are validated against the sort fields.
  - Core: `getQuickben` caches on `globalThis`, so every copy of the package shares one instance per config.
  - Core: field names must be unique without case; reserved names match in any case.
  - Next: 5xx Quickben errors (such as `ConfigError`) are returned as `INTERNAL` without their message.
  - Memory adapter: an update no longer brings back a document deleted by a concurrent commit.
  - Tenancy: a suspended organization is read-only for its members.

### Patch Changes

- Updated dependencies [e70ef29]
- Updated dependencies [d62a1a8]
- Updated dependencies [811793e]
- Updated dependencies [991ab37]
- Updated dependencies [745dd01]
- Updated dependencies [eb5c707]
  - @quickben/core@0.1.0
