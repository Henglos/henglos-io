import { SerialPort } from "serialport";
import type { SerialLink } from "@henglosio/machine";

export type CreatePort = (options: { path: string; baudRate: number; autoOpen: false }) => SerialPort;

/** A board's serial port on this computer (serialport), as @henglosio/machine talks to one. */
export class NodeSerialLink implements SerialLink {

	/** Opens `path` at `baudRate`. `createPort`: tests pass a mock. */
	static async open(path: string, baudRate: number, createPort: CreatePort = options => new SerialPort(options)): Promise<NodeSerialLink> {
		const port = await new Promise<SerialPort>((resolve, reject) => {
			const p = createPort({ path, baudRate, autoOpen: false });
			p.open(err => err ? reject(err) : resolve(p));
		});
		return new NodeSerialLink(port);
	}

	constructor(private readonly port: SerialPort) {}

	write(data: Uint8Array): Promise<void> {
		return new Promise((resolve, reject) => {
			this.port.write(Buffer.from(data), err => err ? reject(err) : this.port.drain(e => e ? reject(e) : resolve()));
		});
	}

	onData(listener: (data: Uint8Array) => void): () => void {
		const handler = (chunk: Buffer) => listener(chunk);
		this.port.on("data", handler);
		return () => { this.port.off("data", handler); };
	}

	setSignals(signals: { dtr?: boolean; rts?: boolean }): Promise<void> {
		const set: { dtr?: boolean; rts?: boolean } = {};
		if (signals.dtr !== undefined) set.dtr = signals.dtr;
		if (signals.rts !== undefined) set.rts = signals.rts;
		return new Promise(resolve => this.port.set(set, () => resolve()));
	}

	setBaudrate(baudrate: number): Promise<void> {
		return new Promise((resolve, reject) => this.port.update({ baudRate: baudrate }, err => err ? reject(err) : resolve()));
	}

	// Awaited, never rejects, never hangs: Windows COM ports are exclusive, so
	// the next task on this port must be able to open it right away. The cap
	// covers a close() callback that never comes (port errored mid-write).
	close(): Promise<void> {
		return new Promise(resolve => {
			if (!this.port.isOpen) return resolve();
			let settled = false;
			const finish = () => { if (settled) return; settled = true; resolve(); };
			const timer = setTimeout(finish, 2000);
			try {
				this.port.close(() => { clearTimeout(timer); finish(); });
			} catch {
				clearTimeout(timer);
				finish();
			}
		});
	}

}
