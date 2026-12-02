from henglosio.sdk import HIOAction, action, SUCCESS

from .oled import stop, text


# Display / Stop Animation — ends an Animate that's playing (from any branch):
# it stops between two frames and goes out its Stopped output. With Erase,
# its frame goes too — even when it's already over, on its last frame.
#
# Wire ids:
#   ACTION_ID  "display/stop animation"
#   configs    "stop animation/name"   (string -> str: the Animate's Name; empty: all of them)
#              "stop animation/erase"  (toggle -> BOOL)
#   outputs    "found" (int: how many animations it stopped or erased)
#
# No wiring configs: an animation knows its display. One that isn't playing
# right now (between two runs of a Timer Trigger's branch) isn't kept from
# starting again — change what that branch plays (a variable and a Switch).


@action("display/stop animation")
class StopAnimationAction(HIOAction):

	async def execute(self, context):
		name = text(context.get("stop animation/name"), "").strip()
		context.set("found", stop(name, bool(context.get("stop animation/erase"))))
		return SUCCESS
