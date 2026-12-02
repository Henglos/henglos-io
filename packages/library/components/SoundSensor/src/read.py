from henglosio.sdk import HIOAction, action, SUCCESS

from .sound import listen, publish


# Sound Sensor / Read — how loud it is: level 0..100 % (how far AO swung over
# Window), the raw swing (peak), the module's own DO (detected), and loud —
# level past Threshold, or DO on.
#
# Wire ids:
#   ACTION_ID  "sound sensor/read"
#   configs    "read/analog pin", "read/digital pin" (pin -> INTEGER — one of them at least),
#              "read/threshold", "read/window", "read/full scale" (float),
#              "read/active" (options -> str: high | low)
#   outputs    "level" (float, %), "peak" (int), "detected", "loud" (bool)
#   Fallback   "error" no_pin


@action("sound sensor/read")
class ReadAction(HIOAction):

	async def execute(self, context):
		found = listen(context, "read")
		if found is None:
			return self.fail("no_pin", "Neither the analog nor the digital pin is set")
		publish(context, found)
		return SUCCESS
