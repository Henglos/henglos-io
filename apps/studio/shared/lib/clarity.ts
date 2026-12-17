import Clarity from "@microsoft/clarity";

// Microsoft Clarity (sessions, heatmaps) — on the production deployment
// only: a production build with NEXT_PUBLIC_HIO_CLARITY_ID set (read at build
// time). Unset — development, a self-hosted studio — nothing is loaded.
const PROJECT_ID = process.env.NEXT_PUBLIC_HIO_CLARITY_ID?.trim() ?? "";

let started = false;

/** Starts Clarity once, when this build has a project for it. */
export function startClarity(): void {
	if (started || process.env.NODE_ENV !== "production" || !PROJECT_ID || typeof window === "undefined") return;
	started = true;
	Clarity.init(PROJECT_ID);
}
