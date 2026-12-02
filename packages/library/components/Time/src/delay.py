from henglosio.sdk import HIOAction, action, sleep_ms, SUCCESS


# Time / Delay — waits for Duration (in Unit), then continues.
#
# Wire ids (lowercased displayNames, see computeWireActionId/computeWireConfigId
# in @henglosio/workflow):
#   ACTION_ID  "time/delay"
#   configs    "delay/duration" (float)
#              "delay/unit"     (options -> str: "ms" | "s" | "min")
#   output     "duration"       (int, the time waited in milliseconds)
#
# The wait is a sleep, not a busy loop: the rest of the runtime keeps running
# meanwhile — but the program itself stops here, nothing after it runs yet.

_UNITS = {"ms": 1, "s": 1000, "min": 60000}


@action("time/delay")
class DelayAction(HIOAction):

	async def execute(self, context):

		duration = context.get("delay/duration")
		unit = context.get("delay/unit")
		scale = _UNITS.get(str(unit) if unit is not None else "ms")

		if duration is None or duration < 0:
			return self.fail("duration", "Duration must be 0 or more")
		if scale is None:
			return self.fail("unit", "Unknown Unit: %s" % unit)

		# round, not int: Duration arrives as a float32 — 0.06 s is
		# 0.0599999..., which int() would cut to 59 ms.
		ms = round(duration * scale)
		await sleep_ms(ms)

		context.set("duration", ms)
		return SUCCESS
