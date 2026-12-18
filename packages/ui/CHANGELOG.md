# @henglosio/ui

## 4.0.0

### Major Changes

- Board firmware scripts are Python run by hio-firmware (.ts scripts and @henglosio/runner are gone); boards may declare a browser section.

## 3.0.0

### Major Changes

- Every HenglosIO package now shares its major: compatible means the same major. Boards and components depend on platform ^3.0.0.

## 1.2.1

### Patch Changes

- A toast's detail keeps its line breaks.

## 1.2.0

### Minor Changes

- `Dropdown` has nested menus — `Dropdown.Sub`, `Dropdown.SubTrigger` and `Dropdown.SubContent`. `Dropdown.Trigger` with `asChild` leaves the element given as it is: its border, background and padding are no longer reset.

## 1.1.0

### Minor Changes

- 663a62b: Progress.Root `indeterminate`: a segment sliding across the track, for work whose progress isn't known.
