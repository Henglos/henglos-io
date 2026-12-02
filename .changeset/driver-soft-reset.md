---
"@henglosio/cli": patch
---

The driver soft-resets the board in its raw REPL before anything runs there: a Record (or Flash, or a file write) after a program holding a lot of memory no longer fails with MemoryError.
