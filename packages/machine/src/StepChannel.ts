import type { DriverMessage, MachineMessage } from "./protocol.js";

/**
 * The line to a step running in a machine: what it sends, and how to answer.
 * A runtime makes one out of whatever reaches the step — a process's stdin and
 * stdout (the driver's lineChannel).
 */
export interface StepChannel {

	/** The step's messages, as they come — ends when the step's output does. */
	messages: AsyncIterable<MachineMessage>;
	send(message: DriverMessage): void;
	/** The driver is done with the step: it sees its input end, where it can. */
	close(): void;
	/** How the step's process ended. */
	exit: Promise<number>;

}
