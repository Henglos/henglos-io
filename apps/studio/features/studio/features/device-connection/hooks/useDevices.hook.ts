import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";
import type { Device } from "@henglosio/shared";
import { getAppSocket } from "@/shared/lib/socket";
import {
	BrowserSelectedAtom,
	DevicesAtom,
	DeviceSelectionAtom,
	DriverConnectionAtom,
} from "@/features/studio/store/driver.store";
import { listDevices } from "@/shared/api";
import { browserDevice, browserDevices } from "@/features/studio/features/browser-runtime/browserPorts";
import { webSerialSupported } from "@/features/studio/features/browser-runtime/webSerial";

/**
 * The devices of what's picked to run the workflow: a driver's (the boards
 * plugged into its machine), or the browser's (the Web Serial ports this page
 * may use — `addDevice` asks the user for another).
 */
export const useDevices = () => {
	const driverConnection = useAtomValue(DriverConnectionAtom);
	const browserSelected = useAtomValue(BrowserSelectedAtom);
	const devices = useAtomValue(DevicesAtom);
	const setDevices = useSetAtom(DevicesAtom);
	const [selectedDevice, setSelected] = useAtom(DeviceSelectionAtom);

	const driverId = driverConnection?.id ?? null;
	const driverOnline = driverConnection?.online ?? false;

	// The browser's ports: those granted to this page, as they come and go.
	useEffect(() => {
		if (!browserSelected || !webSerialSupported()) return;

		let live = true;
		const refresh = () => {
			void browserDevices().then(list => { if (live) setDevices(list); }).catch(() => {});
		};
		refresh();

		navigator.serial.addEventListener("connect", refresh);
		navigator.serial.addEventListener("disconnect", refresh);

		return () => {
			live = false;
			navigator.serial.removeEventListener("connect", refresh);
			navigator.serial.removeEventListener("disconnect", refresh);
			setDevices([]);
		};
	}, [browserSelected, setDevices]);

	// A driver's devices.
	useEffect(() => {
		if (browserSelected) return;
		// The devices endpoint proxies to the driver daemon, so it only works
		// while the driver is online — otherwise the backend rejects with
		// "The driver is offline.".
		if (!driverId || !driverOnline) {
			setDevices([]);
			setSelected(null);
			return;
		}

		listDevices(driverId).then(setDevices).catch(() => setDevices([]));

		const socket = getAppSocket();

		const onConnected = (device: Device) => setDevices((prev) => prev.some((d) => d.port === device.port) ? prev : [...prev, device]);
		const onDisconnected = (device: Device) => setDevices((prev) => prev.filter((d) => d.port !== device.port));

		socket.on("device:connected", onConnected);
		socket.on("device:disconnected", onDisconnected);

		return () => {
			socket.off("device:connected", onConnected);
			socket.off("device:disconnected", onDisconnected);
			setDevices([]);
		};
	}, [browserSelected, driverId, driverOnline, setDevices, setSelected]);

	const selectDevice = (device: Device | null) => setSelected(device);

	/**
	 * Another port for the browser, picked by the user (Web Serial asks — from
	 * a click only), and selected. Null when none was picked.
	 */
	const addDevice = async (): Promise<Device | null> => {
		let port: SerialPort;
		try {
			port = await navigator.serial.requestPort();
		} catch {
			return null;
		}
		const device = browserDevice(port);
		setDevices(prev => prev.some(d => d.port === device.port) ? prev : [...prev, device]);
		setSelected(device);
		return device;
	};

	return { devices, selectedDevice, selectDevice, addDevice, browserSelected };

};
