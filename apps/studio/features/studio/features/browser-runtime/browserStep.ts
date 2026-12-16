import { atom } from "jotai";

/**
 * What a browser task waits on the user for — the browser lets a page pick a
 * port or a drive only from a click. Shown as a button next to Flash; `run` is
 * its click.
 */
export type PendingStep = { label: string; hint: string; run: () => void };

export const BrowserStepAtom = atom<PendingStep | null>(null);
