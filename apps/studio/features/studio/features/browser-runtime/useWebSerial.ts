import { useSyncExternalStore } from "react";
import { webSerialSupported } from "./webSerial";

const noChange = () => () => {};

/** Whether this browser has Web Serial — known on the client only: the server renders it as not there. */
export const useWebSerial = (): boolean => useSyncExternalStore(noChange, webSerialSupported, () => false);
