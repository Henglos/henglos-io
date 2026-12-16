import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import type { Device, FlashMethodName, FlashTarget } from "@henglosio/shared";

export type DriverConnection = {
	id: string;
	name: string;
	online: boolean;
};

/**
 * What runs the workflow's tasks: a driver, or the browser itself (the
 * default) — Web Serial for its devices, compile and flash done by the studio
 * (features/browser-runtime), for a board whose package says how.
 */
export type DriverSelection = { kind: "browser" } | ({ kind: "driver" } & DriverConnection);

export const DriverSelectionAtom = atom<DriverSelection>({ kind: "browser" });

/** The driver picked — null while it's the browser. */
export const DriverConnectionAtom = atom<DriverConnection | null>(get => {
	const selection = get(DriverSelectionAtom);
	return selection.kind === "driver" ? { id: selection.id, name: selection.name, online: selection.online } : null;
});

/** Whether the browser is what's picked — its devices are Web Serial ports. */
export const BrowserSelectedAtom = atom(get => get(DriverSelectionAtom).kind === "browser");

export const DeviceSelectionAtom = atom<Device | null>(null);
export const DevicesAtom = atom<Device[]>([]);
// `null` = follow the board's default baud rate (base.connection.serial.baudrates[0]).
// A number is an explicit override picked for this session.
export const BaurateAtom = atom<number | null>(null);

// The last flash target picked, by workflow — the flash dialog opens with it.
export const FlashTargetsAtom = atomWithStorage<Record<string, FlashTarget>>("henglosio:flash-targets", {});

// The flash method picked in the toolbar, by workflow — what Flash writes by.
export const FlashMethodsAtom = atomWithStorage<Record<string, FlashMethodName>>("henglosio:flash-methods", {});
