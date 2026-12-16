import { describe, expect, it } from "vitest";
import { ReplTerminal, type SerialLink } from "../src/index.js";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytes = (s: string) => new TextEncoder().encode(s);

/** A board's REPL, as far as a terminal sees it: answers to what's written. */
class FakeLink implements SerialLink {
	written: number[] = [];
	signals: { dtr?: boolean; rts?: boolean }[] = [];
	closed = false;
	private listeners = new Set<(data: Uint8Array) => void>();

	constructor(private readonly answer: (data: Uint8Array) => string) {}

	async write(data: Uint8Array) {
		this.written.push(...data);
		const reply = this.answer(data);
		if (reply) setTimeout(() => this.emit(reply), 1);
	}
	emit(s: string) { for (const l of this.listeners) l(bytes(s)); }
	onData(listener: (data: Uint8Array) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
	async setSignals(signals: { dtr?: boolean; rts?: boolean }) { this.signals.push(signals); }
	async setBaudrate() {}
	async close() { this.closed = true; }
}

describe("ReplTerminal", () => {

	it("stops the program, keeps its traceback out, and shows a fresh prompt", async () => {
		const link = new FakeLink(data => {
			if (data[0] === 0x03) return "Traceback...\r\nKeyboardInterrupt:\r\n>>> ";
			if (data[0] === 0x0d) return "\r\n>>> ";
			return "";
		});
		const out: string[] = [];
		const terminal = await ReplTerminal.attach(link, data => out.push(text(data)), { dtr: true });
		await new Promise(resolve => setTimeout(resolve, 10));

		expect(link.signals[0]).toEqual({ dtr: true, rts: false });
		expect(out.join("")).toBe("\r\n>>> ");
		expect(link.written).not.toContain(0x02);     // at the friendly prompt already: no Ctrl-B

		await terminal.write(bytes("1+1\r"));
		await terminal.close();
		expect(link.written.slice(-2)).toEqual([0x03, 0x04]);
		expect(link.closed).toBe(true);
	});

	it("leaves a raw REPL a session left behind", async () => {
		const link = new FakeLink(data => {
			if (data[0] === 0x03) return "\r\n>";
			if (data[0] === 0x02) return "\r\nMicroPython v1.29.0\r\n>>> ";
			return "";
		});
		const terminal = await ReplTerminal.attach(link, () => {});
		expect(link.written).toContain(0x02);
		await terminal.close();
	});

	it("closes the link when it can't attach", async () => {
		const link = new FakeLink(() => "");
		link.setSignals = async () => { throw new Error("gone"); };
		await expect(ReplTerminal.attach(link, () => {})).rejects.toThrow("gone");
		expect(link.closed).toBe(true);
	});

});
