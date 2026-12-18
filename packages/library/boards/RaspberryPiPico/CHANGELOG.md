# @henglosio/board-rpi-pico

## 4.0.0

### Major Changes

- Board firmware scripts are Python run by hio-firmware (.ts scripts and @henglosio/runner are gone); boards may declare a browser section.

## 3.0.0

### Major Changes

- Every HenglosIO package now shares its major: compatible means the same major. Boards and components depend on platform ^3.0.0.

## 1.2.0

### Minor Changes

- 62fd885: The Raspberry Pi Pico (RP2040): MicroPython with the runtime frozen in, built in `henglosio/workbench-rp2`, written by UF2. Depends on platform `^2.0.0`.
