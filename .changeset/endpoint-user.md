---
"@quickben/core": patch
---

`handleEndpointRequest` takes a `user` option, for servers that already authenticated the request. It replaces `config.auth` for that request; access rules and the same-origin check still apply. `QuickbenError` takes `details`, plain data sent to the client as `error.details`.
