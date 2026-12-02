---
"@henglosio/component-code": minor
"@henglosio/component-dht": minor
"@henglosio/component-filesystem": minor
"@henglosio/component-gpio": minor
"@henglosio/component-imu": minor
"@henglosio/component-ir": minor
"@henglosio/component-joystick": minor
"@henglosio/component-lcd": minor
"@henglosio/component-pwm": minor
"@henglosio/component-servo": minor
"@henglosio/component-soundsensor": minor
"@henglosio/component-time": minor
"@henglosio/component-ultrasonicsensor": minor
"@henglosio/component-watersensor": minor
"@henglosio/component-wifi": minor
"@henglosio/cli": patch
---

Every Fallback says why — `error` `{ code, message }` with a code to branch on and a message for people (WiFi's `reason` is now its `error`). Needs hio-system 3.1.0 (`fail()`): platform ^3.1.0. `hio create`'s template fails with `self.fail()`.
