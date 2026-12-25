---
"@quickben/plugin-support": patch
---

`support({ team })` replaces `staff` and `canUse`: it lists who works in support, each person with the level `agent` or `lead`. Give `lead` to the people who had access before, and nobody loses anything. Only a lead assigns cases to other people, sees the load of the team, writes to groups and edits the catalog of causes. `support({ overdueEmails })` tells the team by email when a deadline passes. `people.describe` and `relatedLink` also get who reads the case, and `StaffActor` has `level`.
