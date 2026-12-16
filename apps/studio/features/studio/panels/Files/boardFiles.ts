import type { FsListOut, FsReadOut } from "@henglosio/shared";
import * as machine from "@henglosio/machine";
import * as api from "@shared/api";
import { withBoardRepl } from "../../features/browser-runtime/browserBoard";

/**
 * What the Files panel does to the board's files — the same through a driver
 * (its fs tasks, over the hosting) or from the browser (Web Serial, the raw
 * REPL run here: @henglosio/machine's boardFiles, what the driver runs too).
 * `key`: which board it is — a new one is read again.
 */
export type BoardFiles = {
	key: string;
	list(): Promise<FsListOut>;
	read(path: string): Promise<FsReadOut>;
	write(path: string, data: Blob): Promise<FsListOut>;
	remove(path: string): Promise<FsListOut>;
	mkdir(path: string): Promise<FsListOut>;
	rename(path: string, to: string): Promise<FsListOut>;
};

/** The board on `port` of driver `driverId`. */
export const driverFiles = (driverId: string, workflowId: string, port: string): BoardFiles => ({
	key: `${driverId}:${port}`,
	list: () => api.listBoardFiles(driverId, workflowId, port),
	read: path => api.readBoardFile(driverId, workflowId, port, path),
	write: (path, data) => api.writeBoardFile(driverId, workflowId, port, path, data),
	remove: path => api.deleteBoardFile(driverId, workflowId, port, path),
	mkdir: path => api.makeBoardFolder(driverId, workflowId, port, path),
	rename: (path, to) => api.renameBoardFile(driverId, workflowId, port, path, to),
});

/** The board on Web Serial port `port` (`name`: its device's). */
export const browserFiles = (port: SerialPort, name: string): BoardFiles => {
	const on = <T,>(run: (repl: machine.ReplSession) => Promise<T>) => withBoardRepl(port, "the file browser", run);
	return {
		key: `browser:${name}`,
		list: () => on(repl => machine.listBoardFiles(repl)),
		read: path => on(repl => machine.readBoardFile(repl, path)),
		write: async (path, data) => {
			const bytes = new Uint8Array(await data.arrayBuffer());
			return on(repl => machine.writeBoardFile(repl, path, bytes));
		},
		remove: path => on(repl => machine.deleteBoardFile(repl, path)),
		mkdir: path => on(repl => machine.makeBoardFolder(repl, path)),
		rename: (path, to) => on(repl => machine.renameBoardFile(repl, path, to)),
	};
};
