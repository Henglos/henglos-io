// Where the action selected is edited — on the canvas it's always a compact card
// (its name, a summary of its configs, the last run):
//   "panel"   — in the bottom panel's Inspector — Input | Settings | Output, n8n-style.
//   "sidebar" — in the right sidebar instead.
export type NodeLayout = "panel" | "sidebar";

export const NODE_LAYOUT = "panel" as NodeLayout;
