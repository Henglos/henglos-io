from henglosio.sdk import HIOAction, action, SUCCESS, FALLBACK

from .lcd import connect, lost, text


# LCD / Clear — blanks the whole display, or one line of it. "Whole display"
# sets the display up again from scratch (~60 ms): a display showing a row of
# blocks — powered, never initialized — comes back with it.
#
# Wire ids:
#   ACTION_ID  "lcd/clear"
#   configs    "clear/connection", its pins, "clear/address", "clear/size" (as Print's)
#              "clear/line"  (options -> "all" | "1".."4")


@action("lcd/clear")
class ClearAction(HIOAction):

	async def execute(self, context):

		lcd = connect(context, "clear")
		if lcd is None:
			return FALLBACK                 # connect() said why

		line = text(context.get("clear/line"), "all")

		try:
			if line == "all":
				# A full reset, not just a clear: it also brings back a display
				# that lost power or missed its first setup (blocks on line 1).
				lcd.reset()
				return SUCCESS

			row = int(line) - 1
			if not 0 <= row < lcd.rows:
				return self.fail("line", "Line %d is off the display — 1 to %d on this one" % (row + 1, lcd.rows))
			lcd.move(0, row)
			lcd.write(b" " * lcd.columns)
		except ValueError:
			return self.fail("line", "Line must be all or a number, not %s" % line)
		except OSError:
			return lost(context, lcd)

		return SUCCESS
