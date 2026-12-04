---
"@henglosio/component-ir": patch
---

The receiver catches a code right away, noise or not: its interrupt writes every edge into a ring that never stops (the newest overwrite the oldest), and a frame is looked for anywhere in what came — decoded as soon as its last bit is in, not after 10 ms of quiet. Before, ambient noise filled the buffer and the frames after it were dropped until a quiet moment, so it took several presses. Codes that come while a branch runs wait, taken oldest first.
