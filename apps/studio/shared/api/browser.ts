import { http } from "@shared/lib/http";
import type { BrowserRuntimeOut } from "@henglosio/shared/browser";

// What the studio compiles and flashes with when it runs a workflow by itself,
// in the browser — no driver (features/browser-runtime).

/** The workflow's platform: its version, and what its runtime is (packages to compile, files to copy). */
export const getBrowserRuntime = async (workflowId: string): Promise<BrowserRuntimeOut> => {
	const { data } = await http.get<BrowserRuntimeOut>(`/workflows/${workflowId}/browser/runtime`);
	return data;
};

/** The workflow's platform package (.tgz). */
export const getBrowserPlatform = async (workflowId: string): Promise<Uint8Array> => {
	const { data } = await http.get<ArrayBuffer>(`/workflows/${workflowId}/browser/platform`, { responseType: "arraybuffer" });
	return new Uint8Array(data);
};

/** Its board's ready firmware (the board manifest's browser.firmware), checked by the hosting. */
export const getBrowserFirmware = async (workflowId: string): Promise<Uint8Array> => {
	const { data } = await http.get<ArrayBuffer>(`/workflows/${workflowId}/browser/firmware`, { responseType: "arraybuffer" });
	return new Uint8Array(data);
};
