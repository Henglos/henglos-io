---
"@henglosio/hio-system": minor
---

Every Fallback publishes `error` — `{ code, message }`: what the action said (the sdk's `fail()`), or the runtime's (`failed`, `exception`, `conversion`, `memory`). No cap on how many values a run holds, or how big, but the memory: running out is a Fallback with `error` `memory`. A value too big for the board's answer is left out of it and listed (`response/omitted`) — the board keeps it for the next action. The "Pipeline entries" setting (MAX_CONTEXT_ENTRIES) is gone.
