# @henglosio/component-display

## 4.0.0

### Major Changes

- Board firmware scripts are Python run by hio-firmware (.ts scripts and @henglosio/runner are gone); boards may declare a browser section.

## 3.1.0

### Minor Changes

- aaf886f: Display: Animate plays a stacked PBM's frames (a GIF the studio converts) until it ends or Stop Animation stops it — run it in a Timer Trigger's branch to play alongside the flow. Image reads its bitmap from a file (Source: path — binary, hex or base64), as big as the display. Every Fallback says why. The workflow's file config takes `image.animated`.

## 3.0.0

### Major Changes

- Every HenglosIO package now shares its major: compatible means the same major. Boards and components depend on platform ^3.0.0.

## 1.1.2

### Patch Changes

- Works on platform 2.0.0 too (`^1.2.0 || ^2.0.0`) — the runtime it runs on is the same.

## 1.1.1

### Patch Changes

- Manifest written the n8n way: each property has a `name`, `default`, `number` / `boolean` with `typeOptions`, options as `{ name, value }`, `displayOptions` by name. Same configs as before — same wire ids, defaults, ranges and visibility; a hosting with @henglosio/workflow 2.3.0 or later reads it.

## 1.1.0

### Minor Changes

- The sdk is now imported as `henglosio.sdk` (the PyPI package stays `hio-sdk`). hio-system ships it as henglosio/sdk on the board and keeps `hio.sdk` as an alias, so components written for 1.1 still work. Components import `henglosio.sdk` and need platform ^1.2.0. CLI: the component template imports `henglosio.sdk`, and flashing clears a stale /henglosio from the board as well as /hio.
