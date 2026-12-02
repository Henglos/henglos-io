from henglosio.sdk import HIOAction, action, ticks_ms, ticks_diff, SUCCESS


# Time / Elapsed — how long since Start Timer started the timer Name.
#
#   ACTION_ID  "time/elapsed"
#   configs    "elapsed/name" (string -> str)
#   output     "elapsed"      (int, milliseconds)
#
# FALLBACK when no Start Timer with this Name ran before it.

@action("time/elapsed")
class ElapsedAction(HIOAction):

	async def execute(self, context):

		name = context.get("elapsed/name")
		if not name:
			return self.fail("no_name", "No timer Name given")

		started = context.get("timer/" + str(name))
		if started is None:
			return self.fail("no_timer", "No timer called %s — Start Timer it first" % name)

		context.set("elapsed", ticks_diff(ticks_ms(), started))
		return SUCCESS
