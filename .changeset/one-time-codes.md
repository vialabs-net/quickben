---
"@quickben/auth-session": patch
---

`codesPlugin()` adds one-time codes that your app sends to an address, by email or by message. `sendCode` writes a code and calls your `deliver`, `confirmCode` checks what the person typed, and `readCode` tells whether a code still works. The plugin stores only hashes and limits wrong codes, the time between two codes and the codes of a day, by person and by address. It does not need `sessionPlugin()`. `maskEmail` writes an address so that only its owner recognizes it.
