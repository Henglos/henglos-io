from henglosio.sdk import HIOAction, action, SUCCESS, FALLBACK

from .oled import CHAR, blank_slots, connect, lost, number, text, update


# Display / Clear — blanks the whole screen, or one 8-px line of it.
#
# Wire ids:
#   ACTION_ID  "display/clear"
#   configs    "clear/sda pin", "clear/scl pin", "clear/address", "clear/model" (as Print's)
#              "clear/area"           (options -> "all" | "line")
#              "clear/line"           (integer, 1-based; Area "line" only)
#              "clear/update screen"  (toggle  -> BOOL)


@action("display/clear")
class ClearAction(HIOAction):

	async def execute(self, context):

		screen = connect(context, "clear")
		if screen is None:
			return FALLBACK                 # connect() said why

		if text(context.get("clear/area"), "all") == "line":
			y = (int(number(context.get("clear/line"), 1)) - 1) * CHAR
			if not 0 <= y <= screen.height - CHAR:
				return self.fail("line", "Line %d is off the screen — 1 to %d on this one" % (y // CHAR + 1, screen.height // CHAR))
			screen.fb.fill_rect(0, y, screen.width, CHAR, 0)
		else:
			screen.clear()
			blank_slots(screen)

		if update(context, "clear"):
			try:
				screen.show()
			except OSError:
				return lost(context, screen)
		return SUCCESS
