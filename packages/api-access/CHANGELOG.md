# @quickben/api-access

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

No changes in this release.

## 0.4.4

No changes in this release.

## 0.4.3

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

### Patch Changes

- 7838af0: New package `@quickben/api-access` for machine API access, with no runtime dependencies:
  
  - API keys: `createApiKey`, `parseApiKey`, `verifyApiKeySecret`, `bearerToken`. Token format `<prefix>_<keyId>_<secret>`.
  - Scopes: `hasScopes`, `missingScopes`. `"*"` grants every scope.
  - Quotas: `createQuotaLimiter` with fixed and calendar-month windows, `quotaHeaders`. A refused request is not counted.
  - Cache: `createCache`, a read-through JSON cache with tags and hit/miss counters.
  - Stores: `memoryQuotaStore`, `memoryCacheStore`, `redisQuotaStore`, `redisCacheStore` (any client with the `RedisLike` commands, such as ioredis).
