from machine import Pin, SoftI2C
import framebuf

from henglosio.sdk import fail

from . import fonts


# The drawing every action shares — a monochrome I2C OLED: SSD1306 (the
# 0.96" 128x64 / 128x32 modules) or SH1106 (the 1.3" 128x64 ones). Actions
# draw into a frame buffer in RAM (MicroPython's framebuf, built in) and
# send it to the screen with show() — so several actions can compose one
# screen and push it once (see each action's Update Screen).

# Model -> (controller, width, height).
MODELS = {
	"ssd1306_128x64": ("ssd1306", 128, 64),
	"ssd1306_128x32": ("ssd1306", 128, 32),
	"sh1106_128x64": ("sh1106", 128, 64),
}

# framebuf's built-in font: 8x8 pixels per character.
CHAR = 8


class Display:

	def __init__(self, i2c, address: int, controller: str, width: int, height: int) -> None:
		self._i2c = i2c
		self._address = address
		self.controller = controller
		self.width = width
		self.height = height
		self.pages = height // 8
		self.buffer = bytearray(width * self.pages)
		# MONO_VLSB: a byte is 8 vertical pixels of one column — the
		# controllers' own page layout, so the buffer goes out as is.
		self.fb = framebuf.FrameBuffer(self.buffer, width, height, framebuf.MONO_VLSB)
		self.flipped = False
		self._initialize()

	def _command(self, *values: int) -> None:
		for value in values:
			self._i2c.writeto(self._address, bytes((0x80, value)))

	def _data(self, data) -> None:
		self._i2c.writeto(self._address, b"\x40" + data)

	def _initialize(self) -> None:
		# The usual sequences (MicroPython's ssd1306.py, the SH1106 datasheet):
		# off, clocks and multiplex for this height, charge pump on, on.
		tall = self.height > 32
		if self.controller == "sh1106":
			self._command(
				0xAE, 0xD5, 0x80, 0xA8, self.height - 1, 0xD3, 0x00, 0x40,
				0xAD, 0x8B,             # DC-DC on
				0xA1, 0xC8, 0xDA, 0x12,
				0x81, 0xCF, 0xD9, 0x1F, 0xDB, 0x40,
				0xA4, 0xA6,
			)
		else:
			self._command(
				0xAE, 0x20, 0x00,       # horizontal addressing
				0x40, 0xA1, 0xA8, self.height - 1, 0xC8, 0xD3, 0x00,
				0xDA, 0x12 if tall else 0x02,
				0xD5, 0x80, 0xD9, 0xF1, 0xDB, 0x30, 0x81, 0xCF,
				0xA4, 0xA6,
				0x8D, 0x14,             # charge pump on
			)
		self.clear()
		self.show()
		self._command(0xAF)

	def show(self, pages=None) -> None:
		# The buffer to the screen — all of it, or only pages (first, last):
		# 8-px bands, e.g. one line while it scrolls.
		first, last = pages if pages else (0, self.pages - 1)
		first, last = max(first, 0), min(last, self.pages - 1)
		if self.controller == "sh1106":
			# Page addressing only, and 132 columns of RAM with the 128 visible
			# ones from column 2.
			for page in range(first, last + 1):
				self._command(0xB0 | page, 0x02, 0x10)
				start = page * self.width
				self._data(self.buffer[start:start + self.width])
		else:
			self._command(0x21, 0, self.width - 1, 0x22, first, last)
			self._data(self.buffer[first * self.width:(last + 1) * self.width])

	def clear(self) -> None:
		self.fb.fill(0)

	# --- settings ---

	def contrast(self, value: int) -> None:
		self._command(0x81, value)

	def flip(self, on: bool) -> None:
		# Rotated 180°: columns and rows scanned the other way.
		self.flipped = on
		self._command(0xA0 if on else 0xA1, 0xC0 if on else 0xC8)

	def invert(self, on: bool) -> None:
		self._command(0xA7 if on else 0xA6)

	def power(self, on: bool) -> None:
		self._command(0xAF if on else 0xAE)

	# --- drawing ---

	def text(self, content: str, x: int, y: int, scale: int, font: str = "standard", color: int = 1) -> None:
		# `content` in `font` (see fonts.py), `scale` times bigger: each lit
		# pixel of its columns as a scale x scale block. Only lit pixels are
		# drawn — what's under the text stays.
		if font == "standard" and scale <= 1:
			self.fb.text(content, x, y, color)
			return
		fb = self.fb
		for cx, column in enumerate(fonts.columns(content, font)):
			if not column:
				continue
			px = x + cx * scale
			if px >= self.width:
				break
			for bit in range(CHAR):
				if column >> bit & 1:
					fb.fill_rect(px, y + bit * scale, scale, scale, color)

	def bitmap(self, data, width: int, x: int, y: int, scale: int, color: int, transparent: bool) -> int:
		# A MONO_HLSB bitmap (rows of ceil(width / 8) bytes, MSB = leftmost —
		# image2cpp's "horizontal"), `scale` times bigger. Its lit pixels in
		# `color`; the others in the opposite one, unless `transparent`.
		# Returns its height.
		row_bytes = (width + 7) // 8
		height = len(data) // row_bytes
		fb = self.fb
		for ry in range(height):
			for rx in range(width):
				on = data[ry * row_bytes + rx // 8] >> (7 - rx % 8) & 1
				if on:
					fb.fill_rect(x + rx * scale, y + ry * scale, scale, scale, color)
				elif not transparent:
					fb.fill_rect(x + rx * scale, y + ry * scale, scale, scale, 1 - color)
		return height

	def sprite(self, data, width: int, height: int, x: int, y: int, scale: int, color: int) -> None:
		# As bitmap() with only its lit pixels drawn — fast at 1x, where
		# framebuf blits it natively (an animation's frame: the other branches
		# wait while it's drawn). Bigger, pixel by pixel.
		if scale == 1:
			source = framebuf.FrameBuffer(data, width, height, framebuf.MONO_HLSB)
			if color == 1:
				self.fb.blit(source, x, y, 0)
				return
			try:
				# Off: lit pixels erase (a palette maps 1 to 0); key 0 skips the rest.
				palette = framebuf.FrameBuffer(bytearray(1), 2, 1, framebuf.MONO_HLSB)
				palette.pixel(1, 0, 0)
				self.fb.blit(source, x, y, 0, palette)
				return
			except TypeError:
				pass                                    # no palette before MicroPython 1.20
		self.bitmap(data, width, x, y, scale, color, True)

	def snapshot(self, x: int, y: int, width: int, height: int):
		# A copy of an area of the buffer — restore() puts it back.
		copy = framebuf.FrameBuffer(bytearray(width * ((height + 7) // 8)), width, height, framebuf.MONO_VLSB)
		copy.blit(self.fb, -x, -y)
		return copy

	def restore(self, copy, x: int, y: int) -> None:
		self.fb.blit(copy, x, y)

	def polygon(self, x: int, y: int, points, color: int, fill: bool) -> None:
		# The closed shape through `points` ([(x, y), ...], relative to x, y).
		fb = self.fb
		if hasattr(fb, "poly"):
			from array import array
			coords = array("h")
			for px, py in points:
				coords.append(px)
				coords.append(py)
			fb.poly(x, y, coords, color, fill)
			return
		# framebuf.poly is MicroPython 1.20+: the outline by hand, and the
		# inside by scanlines (even-odd, sampled at each row's middle).
		count = len(points)
		if fill:
			ys = [py for _, py in points]
			for row in range(min(ys), max(ys) + 1):
				middle = row + 0.5
				crossings = []
				for i in range(count):
					x1, y1 = points[i]
					x2, y2 = points[(i + 1) % count]
					if (y1 <= middle) != (y2 <= middle):
						crossings.append(x1 + (middle - y1) * (x2 - x1) / (y2 - y1))
				crossings.sort()
				for i in range(0, len(crossings) - 1, 2):
					start = int(crossings[i] + 0.5)
					end = int(crossings[i + 1] - 0.5)
					if end >= start:
						fb.hline(x + start, y + row, end - start + 1, color)
		for i in range(count):
			x1, y1 = points[i]
			x2, y2 = points[(i + 1) % count]
			fb.line(x + x1, y + y1, x + x2, y + y2, color)


# One Display per wiring, kept across runs: setting one up blanks it — every
# action and node on the same wiring shares it, so a Print doesn't wipe what
# a Draw left.
_displays = {}


def display(wired) -> "Display | None":
	# The display on that wiring (see wiring()) — None when nothing answers
	# at the address (wrong address or pins, unpowered).
	found = _displays.get(wired)
	if found is not None:
		return found

	sda, scl, address, model = wired
	controller, width, height = MODELS[model]
	try:
		i2c = SoftI2C(scl=Pin(scl), sda=Pin(sda), freq=400000)
		found = Display(i2c, address, controller, width, height)
	except OSError:
		return None

	_displays[wired] = found
	return found


def forget(found: Display) -> None:
	# Drops a display that stopped answering — the next action sets it up
	# again — and the animations' slots on it.
	for key, value in list(_displays.items()):
		if value is found:
			del _displays[key]
	forget_slots(found)


def wiring(context, action: str):
	# (sda, scl, address, model) of `action`'s configs — the key a display
	# is kept under — or None when one is missing or makes no sense.
	sda = context.get(action + "/sda pin")
	scl = context.get(action + "/scl pin")
	address = parse_address(text(context.get(action + "/address"), "0x3C"))
	model = text(context.get(action + "/model"), "ssd1306_128x64")
	if sda is None or scl is None or sda == scl or address is None or model not in MODELS:
		return None
	return sda, scl, address, model


def connect(context, action: str) -> "Display | None":
	# The display `action`'s wiring configs point at — or None, with its
	# Fallback's "error" published: the wiring makes no sense, or nothing
	# answers there. The action returns FALLBACK on None.
	wired = wiring(context, action)
	if wired is None:
		fail(context, "wiring", "Set SDA and SCL (two different pins), the Address in hex (0x3C) and a Model")
		return None
	screen = display(wired)
	if screen is None:
		sda, scl, address, _ = wired
		fail(context, "no_display", "No display answers at 0x%02X on SDA %s / SCL %s — check the wiring, the Address and its power" % (address, sda, scl))
	return screen


def lost(context, screen: Display) -> str:
	# The display stopped answering mid-way (a loose wire, its power): it's
	# set up again by the next action. Returns FALLBACK, "error" published.
	forget(screen)
	return fail(context, "no_display", "The display stopped answering — check its wiring and power")


def update(context, action: str) -> bool:
	# Update Screen: send the buffer now (default), or leave it for a later action.
	value = context.get(action + "/update screen")
	return True if value is None else bool(value)


def parse_address(value: str) -> "int | None":
	# Hex, as the modules print it: "0x3C" or "3C" -> 0x3C. None outside the 7-bit range.
	value = value.strip().lower()
	if value.startswith("0x"):
		value = value[2:]
	try:
		address = int(value, 16)
	except ValueError:
		return None
	return address if 0 <= address <= 0x7F else None


def text(value, default: str) -> str:
	# A string/options config arrives as a str.
	return str(value) if value is not None else default


def number(value, default: float) -> float:
	return default if value is None else value


def show_value(value, decimals: int) -> str:
	# What Text shows — text as is, a bound number or bool formatted: whole
	# numbers without decimals, others with `decimals`.
	if value is None:
		return ""
	if isinstance(value, bool):
		return "ON" if value else "OFF"
	if isinstance(value, float):
		if value == int(value) and abs(value) < 1e9:
			return str(int(value))
		return ("%." + str(decimals) + "f") % value
	if isinstance(value, int):
		return str(value)
	return value if isinstance(value, str) else bytes(value).decode()


def format_text(template: str, value: str) -> str:
	# Format around Text: "{}" stands for it ("Temp: {} C"); without one,
	# Format goes before it. Empty: just the Text.
	if not template:
		return value
	if "{}" in template:
		return template.replace("{}", value, 1)
	return template + value


def parse_points(value: str) -> "list | None":
	# "x,y x,y x,y" (or ";" between them) -> [(x, y), ...]; None unless it's
	# at least 3 whole-number vertices.
	points = []
	for pair in value.replace(";", " ").split():
		parts = pair.split(",")
		if len(parts) != 2:
			return None
		try:
			points.append((int(parts[0]), int(parts[1])))
		except ValueError:
			return None
	return points if len(points) >= 3 else None


def read_file(path: str) -> "bytes | None":
	# A file's whole content on the board's filesystem — None when it's
	# missing (or no path was given).
	if not path:
		return None
	try:
		with open(path, "rb") as file:
			return file.read()
	except OSError:
		return None


def decode_bitmap(content: bytes, encoding: str) -> "bytes | None":
	# The bytes of a bitmap file: as they are (binary), hex ("00ff…", or
	# "0x00, 0xFF, …" saved from image2cpp) or base64. None when it isn't valid.
	if encoding == "binary":
		return content or None
	import binascii
	try:
		value = str(content, "ascii")
		if encoding == "base64":
			return binascii.a2b_base64("".join(value.split())) or None
		digits = "".join(value.lower().replace("0x", "").replace(",", " ").split())
		return binascii.unhexlify(digits) or None
	except (ValueError, TypeError, UnicodeError):
		return None


def pbm_header(data: "bytes | None"):
	# A P4 PBM's header -> (width, height, start, comments): where its rows
	# start in `data`, and the text of its "#" comments. None when it isn't
	# one (or `data` doesn't hold all of the header).
	if not data or data[:2] != b"P4":
		return None

	# "P4", width, height — whitespace between, "#" comments kept aside.
	fields = []
	comments = []
	index = 2
	while len(fields) < 2 and index < len(data):
		char = data[index]
		if char == 35:                                   # "#": to the end of the line
			start = index + 1
			while index < len(data) and data[index] != 10:
				index += 1
			try:
				comments.append(str(data[start:index], "ascii").strip())
			except UnicodeError:
				pass
		elif 48 <= char <= 57:                           # a number
			start = index
			while index < len(data) and 48 <= data[index] <= 57:
				index += 1
			fields.append(int(str(data[start:index], "ascii")))
			continue
		index += 1
	if len(fields) < 2 or index >= len(data) or fields[0] < 1 or fields[1] < 1:
		return None
	return fields[0], fields[1], index + 1, comments     # one whitespace after the height


def parse_pbm(data: "bytes | None"):
	# A P4 PBM (an attached file — the studio turns images into one) ->
	# (width, rows): rows of ceil(width / 8) bytes, MSB first, a set bit lit
	# — what Display.bitmap() draws. None when it isn't one.
	header = pbm_header(data)
	if header is None:
		return None
	width, height, start, _ = header
	rows = data[start:start + ((width + 7) // 8) * height]
	if len(rows) != ((width + 7) // 8) * height:
		return None
	return width, rows


# --- animations ---
#
# An animation file is a P4 PBM with its frames stacked top to bottom, each
# as tall as the next. The studio writes how many and how long each shows
# in a comment — "# hio-anim frames=12 delays=100,80,…" (ms; one value: all
# the same). Without it — a sprite sheet made by hand — Frame Height says
# where one ends.

# The most a header (and its delays) can take — read at once, before the frames.
_HEADER_BYTES = 1024


class Animation:
	# An open animation file: one frame at a time read from it (seek), so
	# only one frame is ever in memory, however many it has.

	def __init__(self, file, width: int, height: int, frames: int, delays: list, start: int) -> None:
		self._file = file
		self.width = width
		self.height = height            # one frame's
		self.frames = frames
		self.delays = delays            # ms, one per frame — [] when the file doesn't say
		self._start = start
		self.frame_bytes = ((width + 7) // 8) * height
		self.buffer = bytearray(self.frame_bytes)

	def read(self, index: int) -> "bytearray | None":
		# Frame `index`'s rows — in self.buffer, overwritten by the next read.
		try:
			self._file.seek(self._start + index * self.frame_bytes)
			if self._file.readinto(self.buffer) != self.frame_bytes:
				return None
		except OSError:
			return None
		return self.buffer

	def delay(self, index: int, default: int) -> int:
		if not self.delays:
			return default
		return self.delays[index] if index < len(self.delays) else self.delays[-1]

	def close(self) -> None:
		try:
			self._file.close()
		except OSError:
			pass


def _anim_comment(comments: list):
	# "hio-anim frames=N delays=a,b,…" -> (frames, delays) — None without one.
	for comment in comments:
		words = comment.split()
		if not words or words[0] != "hio-anim":
			continue
		frames, delays = 0, []
		try:
			for word in words[1:]:
				key, _, value = word.partition("=")
				if key == "frames":
					frames = int(value)
				elif key == "delays":
					delays = [max(0, int(delay)) for delay in value.split(",") if delay]
		except ValueError:
			return None
		return frames, delays
	return None


def open_animation(path: str, frame_height: int) -> "Animation | str":
	# The animation at `path` — its frames from the file's own comment, or
	# frame_height px each (a sprite sheet), or the whole image as one frame.
	# Why it can't be, as a message, when it's missing or the sizes don't add up.
	if not path:
		return "No animation attached (or no Path given)"
	try:
		file = open(path, "rb")
	except OSError:
		return "No file at %s — an attached one goes with the workflow when a session starts" % path
	try:
		header = pbm_header(file.read(_HEADER_BYTES))
		if header is None:
			file.close()
			return "%s isn't a P4 PBM" % path
		width, height, start, comments = header

		described = _anim_comment(comments)
		delays = []
		if described is not None and described[0] > 0:
			frames, delays = described
		elif frame_height > 0:
			if height % frame_height:
				file.close()
				return "Frame Height %d doesn't divide the sheet's %d px" % (frame_height, height)
			frames = height // frame_height
		else:
			frames = 1
		if height % frames:
			file.close()
			return "%s says %d frames, which don't divide its %d px" % (path, frames, height)
		return Animation(file, width, height // frames, frames, delays, start)
	except (OSError, MemoryError) as error:
		file.close()
		return "Couldn't read %s: %r" % (path, error)


class Slot:
	# An animation's place on a screen, by its name: the area it draws in,
	# what was under it (Background keep) — kept after it ends on its last
	# frame, so the next run of the same name (a Timer Trigger's loop) draws
	# over the real background, not over that frame — and the run playing.

	def __init__(self, screen: Display, area: tuple, keep: bool, color: int, background=None) -> None:
		self.screen = screen
		self.area = area                # (x, y, width, height), px on screen
		self.keep = keep
		self.color = color
		x, y, width, height = area
		if keep and background is None:
			background = screen.snapshot(x, y, width, height)
		self.background = background if keep else None
		self.playing = False
		self.stopped = False            # Stop Animation (or a new run) — seen between frames
		self.erase = False              # ... and asked it to erase what it shows

	def matches(self, screen: Display, area: tuple, keep: bool, color: int) -> bool:
		return self.screen is screen and self.area == area and self.keep == keep and self.color == color

	def clean(self) -> None:
		# The area as it was: the background (keep), or blank — in the
		# opposite of Color, so the frames show.
		x, y, width, height = self.area
		if self.background is not None:
			self.screen.restore(self.background, x, y)
		else:
			self.screen.fb.fill_rect(x, y, width, height, 1 - self.color)

	def pages(self) -> tuple:
		_, y, _, height = self.area
		return y // 8, (y + height - 1) // 8


# The animations' slots, by name — Stop Animation finds them here.
_slots = {}


def claim(name: str, screen: Display, area: tuple, keep: bool, color: int) -> Slot:
	# The slot a new run of `name` plays in — the one it left, when it's the
	# same place (its background still good), or a fresh one. A run still
	# playing under that name is stopped (it ends between two frames).
	old = _slots.get(name)
	background = None
	if old is not None:
		same = old.matches(screen, area, keep, color)
		if not old.playing and same:
			old.stopped = old.erase = False
			old.playing = True
			return old
		if old.playing:
			old.stopped = True          # it ends between two frames, and leaves the area to this one
		else:
			old.clean()                 # moved or changed: its last frame goes
		if same:
			background = old.background
	slot = Slot(screen, area, keep, color, background)
	slot.playing = True
	_slots[name] = slot
	return slot


def release(name: str, slot: Slot, erase: bool) -> None:
	# A run's end: its last frame stays (the slot is kept for the next run),
	# or goes — the background back, the slot forgotten. A run another took
	# over from leaves the area to it.
	slot.playing = False
	if _slots.get(name) is not slot:
		return
	if erase or slot.erase:
		del _slots[name]
		slot.clean()
		try:
			slot.screen.show(slot.pages())
		except OSError:
			pass                        # the next action finds out (and sets it up again)


def blank_slots(screen: Display) -> None:
	# The whole screen was cleared: what's under each animation is blank now
	# — what one puts back (or the next run of it, over its last frame).
	for slot in _slots.values():
		if slot.screen is screen and slot.background is not None:
			slot.background.fill(0)


def forget_slots(screen: Display) -> None:
	# A display that stopped answering takes its slots along.
	for key, slot in list(_slots.items()):
		if slot.screen is screen:
			del _slots[key]


def stop(name: str, erase: bool) -> int:
	# Stops the animation `name` — every one when it's empty — and, with
	# `erase`, takes its frame off the screen (also once it's over). How
	# many it found.
	names = [name] if name else list(_slots)
	count = 0
	for key in names:
		slot = _slots.get(key)
		if slot is None:
			continue
		count += 1
		if slot.playing:
			slot.stopped = True
			slot.erase = slot.erase or erase
		elif erase:
			del _slots[key]
			slot.clean()
			try:
				slot.screen.show(slot.pages())
			except OSError:
				forget(slot.screen)
	return count


def printable(content: str) -> str:
	# framebuf's font is ASCII: accents as their plain letter, the rest "?".
	plain = {"á": "a", "à": "a", "â": "a", "ã": "a", "é": "e", "ê": "e", "í": "i", "ó": "o", "ô": "o", "õ": "o",
		"ú": "u", "ü": "u", "ç": "c", "Á": "A", "À": "A", "Â": "A", "Ã": "A", "É": "E", "Ê": "E", "Í": "I",
		"Ó": "O", "Ô": "O", "Õ": "O", "Ú": "U", "Ç": "C", "°": "o"}
	out = ""
	for char in content:
		char = plain.get(char, char)
		out += char if 32 <= ord(char) < 127 else "?"
	return out
