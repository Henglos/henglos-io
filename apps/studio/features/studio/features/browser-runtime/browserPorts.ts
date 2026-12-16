import type { Device } from "@henglosio/shared";

// The browser's devices: the Web Serial ports this page may use, as the
// Devices a driver lists — the device picker shows either the same way. A
// Device is only text, so each port gets a name here, kept for the page's life.

const names = new WeakMap<SerialPort, string>();
const ports = new Map<string, SerialPort>();

// USB vendors MicroPython boards come with — their chip, or its USB-serial bridge.
const VENDORS: Record<number, string> = {
	0x303a: "Espressif",
	0x2e8a: "Raspberry Pi",
	0xf055: "MicroPython",
	0x239a: "Adafruit",
	0x10c4: "Silicon Labs",
	0x1a86: "WCH",
	0x0403: "FTDI",
	0x067b: "Prolific",
};

const hex = (id: number) => id.toString(16).padStart(4, "0");

/** `port` as a Device — its name ("USB 303a:1001", "#2" after it for a second one alike), its USB ids. */
export function browserDevice(port: SerialPort): Device {
	const { usbVendorId, usbProductId } = port.getInfo();
	const usbId = usbVendorId === undefined ? undefined : `${hex(usbVendorId)}:${hex(usbProductId ?? 0)}`;

	let name = names.get(port);
	if (!name) {
		const base = usbId ? `USB ${usbId}` : "Serial port";
		name = base;
		for (let n = 2; ports.has(name); n++) name = `${base} #${n}`;
		names.set(port, name);
		ports.set(name, port);
	}

	const device: Device = { port: name };
	if (usbId) device.usbId = usbId;
	const vendor = usbVendorId === undefined ? undefined : VENDORS[usbVendorId];
	if (vendor) device.usbVendor = vendor;
	return device;
}

/** The port behind a browser Device — null for one this page doesn't know. */
export const browserPort = (device: Device): SerialPort | null => ports.get(device.port) ?? null;

/** The ports this page may use and are plugged in, as Devices. */
export async function browserDevices(): Promise<Device[]> {
	return (await navigator.serial.getPorts()).map(browserDevice);
}
