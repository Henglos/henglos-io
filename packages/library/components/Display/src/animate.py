from henglosio.sdk import HIOAction, action, sleep_ms, ticks_diff, ticks_ms, FALLBACK

from .oled import claim, connect, lost, number, open_animation, release, text


# Display / Animate — plays an animation (a GIF the studio converted, or a
# sprite sheet) at X/Y, Loops times. The flow waits while it plays, like a
# Delay: put it in a branch of its own (a Timer Trigger's) for it to run
# alongside the rest — Stop Animation, from anywhere, ends it early.
#
# Wire ids:
#   ACTION_ID  "display/animate"
#   configs    "animate/sda pin", "animate/scl pin", "animate/address", "animate/model" (as Print's)
#              "animate/source"       (options -> "file" | "path")
#              "animate/animation"    (file    -> str: its path on the board; Source file)
#              "animate/path"         (string  -> str: a file on the board; Source path)
#              "animate/frame height" (integer, px; empty: as the file says)
#              "animate/name"         (string  -> str: what Stop Animation names)
#              "animate/x", "animate/y" (integer, px: top-left corner)
#              "animate/scale"        (options -> "1".."4")
#              "animate/speed"        (integer, frames a second; empty: the file's timing)
#              "animate/loops"        (integer; 0: until stopped)
#              "animate/color"        (options -> "on" | "off")
#              "animate/background"   (options -> "keep" | "blank")
#              "animate/at the end"   (options -> "last" | "erase")
#   outputs    "done" (played every loop), "stopped" (Stop Animation, or an
#              Animate of the same name took over)
#
# One frame in memory at a time (read from the file as it goes), and only
# the pages it covers are sent — what the other actions draw elsewhere stays
# theirs. Frames are drawn natively at 1x (framebuf.blit): bigger Scales
# take longer, and the other branches wait while a frame is drawn.

# Without Speed and without timing in the file: 10 frames a second.
_DEFAULT_DELAY = 100

# The shortest frame — the others' turn between two.
_MIN_DELAY = 10


@action("display/animate")
class AnimateAction(HIOAction):

	# Optional: an earlier Animate's would be read in their place.
	clears = ("animate/speed", "animate/frame height")

	async def execute(self, context):

		# Every config read before the first wait.
		screen = connect(context, "animate")
		if screen is None:
			return FALLBACK                 # connect() said why
		if text(context.get("animate/source"), "file") == "path":
			path = text(context.get("animate/path"), "")
		else:
			path = text(context.get("animate/animation"), "")
		frame_height = int(number(context.get("animate/frame height"), 0))
		name = text(context.get("animate/name"), "animation").strip()
		x = int(number(context.get("animate/x"), 0))
		y = int(number(context.get("animate/y"), 0))
		scale = int(text(context.get("animate/scale"), "1"))
		speed = context.get("animate/speed")
		loops = int(number(context.get("animate/loops"), 1))
		color = 0 if text(context.get("animate/color"), "on") == "off" else 1
		keep = text(context.get("animate/background"), "keep") != "blank"
		erase = text(context.get("animate/at the end"), "last") == "erase"
		if scale < 1:
			return self.fail("scale", "Scale must be 1x at least")
		if loops < 0:
			return self.fail("loops", "Loops can't be negative — 0 plays until stopped")
		if speed is not None and speed <= 0:
			return self.fail("speed", "Speed must be above 0 frames a second")

		animation = open_animation(path, frame_height)
		if isinstance(animation, str):
			return self.fail("no_file" if animation.startswith("No ") else "bad_file", animation)

		fixed = None if speed is None else max(_MIN_DELAY, int(1000 / speed))
		slot = claim(name, screen, (x, y, animation.width * scale, animation.height * scale), keep, color)
		pages = slot.pages()
		outcome = "done"
		try:
			loop = 0
			while outcome == "done" and (loops == 0 or loop < loops):
				for index in range(animation.frames):
					if slot.stopped:
						outcome = "stopped"
						break
					began = ticks_ms()
					rows = animation.read(index)
					if rows is None:
						outcome = self.fail("bad_file", "Frame %d is missing from the file — is it cut short?" % (index + 1))
						break
					slot.clean()
					screen.sprite(rows, animation.width, animation.height, x, y, scale, color)
					screen.show(pages)
					delay = fixed if fixed is not None else max(_MIN_DELAY, animation.delay(index, _DEFAULT_DELAY))
					# A frame's time counts from when it began — drawing and sending included.
					await sleep_ms(max(0, delay - ticks_diff(ticks_ms(), began)))
				loop += 1
		except OSError:
			return lost(context, screen)
		finally:
			# Also when the program stops (the branch is cancelled mid-frame).
			animation.close()
			release(name, slot, erase)

		return outcome
