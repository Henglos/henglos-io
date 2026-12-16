import { listDrivers } from "@/shared/api";
import { getAppSocket } from "@/shared/lib/socket";
import type {
	BackendDriverConnectedOutDTO,
	BackendDriverDisconnectedOutDTO,
	DriverItem,
} from "@henglosio/shared";
import { useAtom, useSetAtom } from "jotai";
import { useEffect, useState } from "react";
import { DeviceSelectionAtom, DriverSelectionAtom, type DriverSelection } from "@/features/studio/store/driver.store";

export const useDrivers = () => {
	const [drivers, setDrivers] = useState<DriverItem[]>([]);
	const [selection, setSelection] = useAtom(DriverSelectionAtom);
	const setDevice = useSetAtom(DeviceSelectionAtom);

	// Another driver (or the browser): the device picked was the last one's.
	const choose = (next: DriverSelection) => {
		const same = next.kind === selection.kind && (next.kind === "browser" || (selection.kind === "driver" && next.id === selection.id));
		if (!same) setDevice(null);
		setSelection(next);
	};

	useEffect(() => {
		const socket = getAppSocket();

		listDrivers().then(setDrivers);

		const onConnected = ({ driverId }: BackendDriverConnectedOutDTO) =>
			setDrivers((prev) =>
				prev.map((d) =>
					d.id === driverId ? { ...d, online: true } : d,
				),
			);

		const onDisconnected = ({
			driverId,
		}: BackendDriverDisconnectedOutDTO) =>
			setDrivers((prev) =>
				prev.map((d) =>
					d.id === driverId ? { ...d, online: false } : d,
				),
			);

		socket.on("driver:connected", onConnected);
		socket.on("driver:disconnected", onDisconnected);

		return () => {
			socket.off("driver:connected", onConnected);
			socket.off("driver:disconnected", onDisconnected);
		};
	}, []);

	// The driver picked follows the list: gone from it, the browser is back.
	useEffect(() => {
		if (selection.kind !== "driver") return;

		const match = drivers.find((driver) => driver.id === selection.id);

		if (!match) {
			setDevice(null);
			setSelection({ kind: "browser" });
			return;
		}

		if (match.online !== selection.online) {
			setSelection({ ...selection, online: match.online });
		}
	}, [drivers, selection, setSelection, setDevice]);

	const connectDriver = (driver: DriverItem) => choose({ kind: "driver", id: driver.id, name: driver.name, online: driver.online });
	const selectBrowser = () => choose({ kind: "browser" });

	return { drivers, selection, connectDriver, selectBrowser };
};
