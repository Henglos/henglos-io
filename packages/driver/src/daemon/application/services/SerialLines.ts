import { SerialPort } from "serialport";
import { serialLinesFor, type SerialLineState } from "@henglosio/machine";

export type { SerialLineState };

/** The DTR and RTS to set on `path` — see @henglosio/machine's serialLinesFor. */
export async function serialLines(path: string): Promise<SerialLineState> {
	const info = await SerialPort.list().then(ports => ports.find(port => port.path === path), () => undefined);
	return serialLinesFor(info?.vendorId);
}
