---
"@henglosio/component-imu": patch
---

Orientation settles in the same time however often it runs: Gyro Weight is the gyro's share for readings 10 ms apart, and runs further apart trust gravity more (a ~0.24 s time constant at 96 %). Before, the weight was taken per run, so a flow looping every few hundred milliseconds crawled towards the angle by 4 % a run and read close to 0 for seconds.
