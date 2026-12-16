/**
 * An open serial port to a board, whatever opens it — serialport in the driver,
 * Web Serial in a browser, a fake in the tests.
 */
export interface SerialLink {

	/** Writes `data`; resolves once it's out. */
	write(data: Uint8Array): Promise<void>;

	/** The board's bytes, as they come. Returns what stops listening. */
	onData(listener: (data: Uint8Array) => void): () => void;

	/** Sets DTR and/or RTS (the board's reset and boot lines, on most). */
	setSignals(signals: { dtr?: boolean; rts?: boolean }): Promise<void>;

	/** Changes the port's speed. */
	setBaudrate(baudrate: number): Promise<void>;

	/** Closes the port. Never rejects, never hangs: the next one must be able to open it. */
	close(): Promise<void>;

}
