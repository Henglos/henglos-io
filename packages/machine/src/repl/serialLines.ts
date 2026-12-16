// How a board's DTR and RTS are set once its port is open — the driver's
// (serialport) and the browser's (Web Serial) alike.
//
// A board behind a USB-serial bridge (CP210x, CH340, FTDI…) has the usual
// auto-program circuit: an asserted RTS holds EN low (a permanent reset), DTR
// pulls the boot pin — so both are released. Espressif's own USB (303A) wires
// them to reset and boot too.
//
// A board with native USB through TinyUSB (the RP2040's MicroPython) takes a
// released DTR for "no terminal": its output buffer may then be overwritten
// when it fills, so anything longer than it (a file listing, a file) arrives
// cut and scrambled. Those get DTR, by their USB vendor id.
const DTR_VENDORS = new Set([
	0x2e8a, // Raspberry Pi (RP2040, RP2350)
	0xf055, // MicroPython
]);

export type SerialLineState = { dtr: boolean; rts: boolean };

/** The DTR and RTS for a port of USB vendor `vendorId` (hex text or a number): DTR for a native USB board, both released otherwise. */
export function serialLinesFor(vendorId: string | number | undefined): SerialLineState {
	const vendor = typeof vendorId === "string" ? parseInt(vendorId, 16) : vendorId;
	return { dtr: vendor !== undefined && DTR_VENDORS.has(vendor), rts: false };
}
