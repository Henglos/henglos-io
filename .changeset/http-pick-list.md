---
"@henglosio/component-http": minor
---

Pick is a list: each row a path and its output's name (or one from the path — main.temp → main_temp), all read in one pass over the JSON file, streamed, not loaded — a 64 KB webhook picks with a few KB. Request Trigger, Request and Read JSON publish each row under its name; `value` and Fields are gone. A pick may be as big as a quarter of the memory free; past that, Read JSON's `count` says how many to read one at a time. Every Fallback says why.
