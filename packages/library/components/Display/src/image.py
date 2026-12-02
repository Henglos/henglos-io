from henglosio.sdk import HIOAction, action, SUCCESS, FALLBACK

from .icons import ICONS, SIZE
from .oled import connect, decode_bitmap, lost, number, parse_pbm, read_file, text, update


# Display / Image — a bitmap: one of the built-in 16x16 icons, an attached
# image file (the studio turns it into a 1-bit PBM), or a file already on
# the board, read here (no size limit but the board's memory).
#
# Wire ids:
#   ACTION_ID  "display/image"
#   configs    "image/sda pin", "image/scl pin", "image/address", "image/model" (as Print's)
#              "image/source"       (options -> "icon" | "file" | "path")
#              "image/icon"         (options -> a name in icons.ICONS; Source icon)
#              "image/bitmap"       (file    -> str: its path on the board, a PBM; Source file)
#              "image/path"         (string  -> str: a file on the board; Source path)
#              "image/encoding"     (options -> "binary" | "hex" | "base64"; Source path)
#              "image/width"        (integer, px; Source path, unless the file is a PBM)
#              "image/x", "image/y" (integer, px: top-left corner)
#              "image/scale"        (options -> "1".."4")
#              "image/color"        (options -> "on" | "off")
#              "image/transparent"  (toggle  -> BOOL: leave unlit pixels as they are)
#              "image/update screen" (toggle -> BOOL)
#   outputs    "width", "height" (int, px, after Scale)
#
# A Path file is a P4 PBM (read as is, Width and Encoding ignored) or a
# MONO_HLSB bitmap — image2cpp's "Horizontal - 1 bit per pixel": rows of
# ceil(Width / 8) bytes, MSB first — as raw bytes, hex or base64. Only the
# path crosses the wire, so it isn't held to a config's size (MAX_DATA_BUFFER).


@action("display/image")
class ImageAction(HIOAction):

	async def execute(self, context):

		screen = connect(context, "image")
		if screen is None:
			return FALLBACK                 # connect() said why

		source = text(context.get("image/source"), "icon")
		if source == "file":
			# An attached file: the config carries where it is on the board.
			attached = text(context.get("image/bitmap"), "")
			if not attached:
				return self.fail("no_file", "No image attached")
			bitmap = parse_pbm(read_file(attached))
			if bitmap is None:
				return self.fail("no_file", "The attached image isn't on the board yet — it goes with the workflow when a session starts")
			width, data = bitmap
		elif source == "path":
			# A file on the board — the action reads it, only its path is sent.
			path = text(context.get("image/path"), "")
			content = read_file(path)
			if content is None:
				return self.fail("no_file", ("No file at " + path) if path else "No Path given")
			bitmap = parse_pbm(content)
			if bitmap is not None:
				width, data = bitmap
			else:
				encoding = text(context.get("image/encoding"), "binary")
				data = decode_bitmap(content, encoding)
				width = int(number(context.get("image/width"), 0))
				if not data:
					return self.fail("bad_bitmap", "%s isn't a bitmap in %s" % (path, encoding))
				if width <= 0 or len(data) % ((width + 7) // 8):
					return self.fail("bad_bitmap", "%s has %d bytes — not whole rows of a %d-px Width (%d bytes each)" % (path, len(data), width, (width + 7) // 8))
		else:
			icon = text(context.get("image/icon"), "heart")
			data = ICONS.get(icon)
			width = SIZE
			if data is None:
				return self.fail("icon", "Unknown Icon: " + icon)

		scale = int(text(context.get("image/scale"), "1"))
		color = 0 if text(context.get("image/color"), "on") == "off" else 1
		transparent = context.get("image/transparent")
		transparent = True if transparent is None else bool(transparent)
		x = int(number(context.get("image/x"), 0))
		y = int(number(context.get("image/y"), 0))

		height = screen.bitmap(data, width, x, y, scale, color, transparent)
		context.set("width", width * scale)
		context.set("height", height * scale)

		if update(context, "image"):
			try:
				screen.show()
			except OSError:
				return lost(context, screen)
		return SUCCESS
