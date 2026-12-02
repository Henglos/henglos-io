import time

from henglosio.sdk import HIOAction, action, sleep_ms, SUCCESS

from .ir import CARRIER_HZ, clamp, frames, number, text, transmitter
from .protocols import PROTOCOLS


# IR / Send — sends a remote's code from an IR LED: its protocol, address
# and command, once or as a held button (Repeats more, a frame period apart).
#
# Wire ids:
#   ACTION_ID  "ir/send"
#   configs    "send/tx pin" (pin     -> INTEGER), "send/protocol" (options -> str),
#              "send/address", "send/command" (string -> str: "0x45" or "69";
#                                              or a bound number),
#              "send/repeats" (integer), "send/carrier" (integer, kHz)
#   goes out   Success, or Fallback for a code that doesn't make sense


@action("ir/send")
class SendAction(HIOAction):

	async def execute(self, context):

		pin = context.get("send/tx pin")
		protocol = text(context.get("send/protocol"), "nec")
		address = number(context.get("send/address"), 0)
		command = number(context.get("send/command"), None)
		if pin is None:
			return self.fail("no_pin", "No TX Pin set")
		if protocol not in PROTOCOLS:
			return self.fail("protocol", "Unknown Protocol: " + protocol)
		if command is None or not 0 <= command <= 0xFF:
			return self.fail("command", "Command must be a number from 0x00 to 0xFF")
		if address is None or not 0 <= address <= 0xFFFF:
			return self.fail("address", "Address must be a number from 0x0000 to 0xFFFF")

		repeats = int(clamp(context.get("send/repeats") or 0, 0, 50))
		carrier = int(clamp(context.get("send/carrier") or CARRIER_HZ / 1000, 30, 60) * 1000)

		led = transmitter(pin, carrier)
		codes, period = frames(protocol, address, command, repeats)
		for i, timings in enumerate(codes):
			started = time.ticks_ms()
			led.send(timings)
			if i < len(codes) - 1:
				# The next one starts a period after this one did.
				await sleep_ms(max(0, period - time.ticks_diff(time.ticks_ms(), started)))

		return SUCCESS
