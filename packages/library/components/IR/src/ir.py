import time
from array import array

from machine import Pin, PWM
from henglosio.sdk import sleep_ms

from .protocols import PROTOCOLS, decode


# What the IR actions share — an IR LED to send with, a receiver module to
# listen with (VS1838B, TSOP38238 and the like: 3 pins, output low while it
# sees the 38 kHz carrier).
#
# Receiving: an interrupt notes when each edge came, in a ring (nothing else
# — it can't allocate, and never stops: the newest edges overwrite the
# oldest). Polling turns the new edges into the gaps between them — timings —
# and looks for a frame anywhere in them: decoded by protocols.py as soon as
# its last bit is in, whatever noise came before or after it.
#
# Sending: the ESP32's RMT makes the carrier and the timings in hardware —
# exact; where it isn't there, PWM for the carrier, switched on and off in
# time by the CPU.

CARRIER_HZ = 38000
# Edges the ring holds — a 32-bit frame has 68: a few frames, the noise
# between them included, wait there between two polls.
_RING = 256
_SLOT = _RING - 1
# Slots left alone when the ring is (nearly) full: the interrupt may be
# writing them while they're read.
_MARGIN = 16
# Edge counts wrap here: a small int, never allocated by the interrupt.
_WRAP = 0x3FFFFFFF
# Timings kept while no frame is in them: enough for a frame half-way in.
_KEEP = 66


class Receiver:

	def __init__(self, pin: int) -> None:
		self._edges = array("i", [0] * _RING)
		# Edges the interrupt wrote so far (wrapping) — slot head & _SLOT is next.
		self._head = array("i", [0])
		self._tail = 0              # edges read so far, as _head counts them
		self._prev = None           # when the last edge read came, in µs
		self._timings = []          # gaps between the edges read, not decoded yet
		self._fresh = False         # whether _timings changed since the last look
		self._pin = Pin(pin, Pin.IN)
		# The last code decoded — what a held button's repeat frames repeat.
		self.last = None
		edges, head = self._edges, self._head

		def edge(_pin):
			n = head[0]
			edges[n & _SLOT] = time.ticks_us()
			head[0] = (n + 1) & _WRAP

		try:
			self._pin.irq(edge, Pin.IRQ_FALLING | Pin.IRQ_RISING, hard=True)
		except TypeError:
			self._pin.irq(edge, Pin.IRQ_FALLING | Pin.IRQ_RISING)

	def clear(self) -> None:
		# Forgets what came so far — only edges from now on count.
		self._tail = self._head[0]
		self._prev = None
		self._timings = []
		self._fresh = False

	def _read(self) -> None:
		# The edges that came since the last read, as timings.
		head = self._head[0]
		count = (head - self._tail) & _WRAP
		if not count:
			return
		timings = self._timings
		if count > _RING - _MARGIN:
			# The ring went round (or is about to, while this reads): the
			# oldest are overwritten — what's left of them breaks the chain of
			# gaps, the newest still count.
			count = _RING - _MARGIN
			self._tail = (head - count) & _WRAP
			self._prev = None
			timings.clear()
		edges, tail, prev = self._edges, self._tail, self._prev
		for i in range(count):
			at = edges[(tail + i) & _SLOT]
			if prev is not None:
				timings.append(time.ticks_diff(at, prev))
			prev = at
		self._tail, self._prev = head, prev
		self._fresh = True

	def code(self):
		# (protocol, address, command, repeat) of a frame that came in — the
		# oldest one not taken yet; a held button's repeat gives the last code
		# again, marked repeat. None while nothing (or only noise) came.
		self._read()
		if not self._fresh:
			return None
		timings = self._timings
		at = 0
		while at < len(timings):
			found = decode(timings, at)
			if found is None:
				at += 1
				continue
			protocol, address, command, repeat, used = found
			# Used up, with whatever came before it — the rest may hold another.
			del timings[:at + used]
			at = 0
			if repeat:
				if self.last is None or self.last[0] != protocol:
					continue
				return self.last[:3] + (True,)
			self.last = (protocol, address, command, False)
			return self.last
		# No frame: only the tail can still become one.
		if len(timings) > _KEEP:
			del timings[:len(timings) - _KEEP]
		self._fresh = False
		return None


_receivers = {}             # pin -> Receiver


def receiver(pin: int) -> Receiver:
	found = _receivers.get(pin)
	if found is None:
		found = _receivers[pin] = Receiver(pin)
	return found


class Transmitter:

	def __init__(self, pin: int, carrier: int) -> None:
		self.carrier = carrier
		self._rmt = _rmt(pin, carrier)
		self._pwm = None
		if self._rmt is None:
			self._pwm = PWM(Pin(pin), freq=carrier, duty_u16=0)

	def send(self, timings) -> None:
		# The marks and spaces, as the light goes — returns once they're out.
		if self._rmt is not None:
			self._rmt.write_pulses(tuple(timings), True)
			try:
				self._rmt.wait_done(timeout=200)
			except TypeError:
				self._rmt.wait_done()
			return
		# The carrier on for a mark, off for a space — timed against the clock,
		# not slept, so the errors don't add up.
		lit = 65535 // 3
		at = time.ticks_us()
		for i, duration in enumerate(timings):
			self._pwm.duty_u16(lit if i % 2 == 0 else 0)
			at = time.ticks_add(at, duration)
			while time.ticks_diff(at, time.ticks_us()) > 0:
				pass
		self._pwm.duty_u16(0)


def _rmt(pin: int, carrier: int):
	# The ESP32's RMT at 1 µs a tick, with the carrier — its arguments changed
	# between MicroPython versions, both are tried. None where there's no RMT.
	try:
		import esp32
	except ImportError:
		return None
	for options in ({"clock_div": 80}, {"resolution_hz": 1_000_000}):
		try:
			return esp32.RMT(0, pin=Pin(pin), tx_carrier=(carrier, 33, 1), **options)
		except (TypeError, ValueError):
			continue
		except OSError:
			return None
	return None


_transmitters = {}          # (pin, carrier) -> Transmitter


def transmitter(pin: int, carrier: int) -> Transmitter:
	key = (pin, carrier)
	found = _transmitters.get(key)
	if found is None:
		# One RMT channel: another pin or carrier gives the old one up first.
		for other_key, other in list(_transmitters.items()):
			if other._rmt is not None:
				try:
					other._rmt.deinit()
				except AttributeError:
					pass
			del _transmitters[other_key]
		found = _transmitters[key] = Transmitter(pin, carrier)
	return found


def frames(protocol: str, address: int, command: int, repeats: int):
	# What sending a code takes: the frame, then `repeats` more as a held
	# button sends them — with the period each starts on, in ms.
	encode, _, period, repeat = PROTOCOLS[protocol]
	first = encode(address, command)
	again = repeat() if repeat is not None else first
	return [first] + [again] * repeats, period


_TIMEOUT_MS = 1000
_POLL_MS = 10


async def wait_code(context, action: str):
	# The next code on the action's receiver — None when the time ran out, or
	# False when its pin isn't set. A held button's repeats only with Repeats on.
	pin = context.get(action + "/rx pin")
	if pin is None:
		return False
	timeout = int(clamp(context.get(action + "/timeout") or _TIMEOUT_MS, 10, 60000))
	repeats = bool(context.get(action + "/repeats"))

	rx = receiver(pin)
	# Only what comes from now on — not a press from before the action ran.
	rx.clear()
	deadline = time.ticks_add(time.ticks_ms(), timeout)
	while True:
		found = rx.code()
		if found is not None and (repeats or not found[3]):
			return found
		if time.ticks_diff(deadline, time.ticks_ms()) <= 0:
			return None
		await sleep_ms(_POLL_MS)


def publish(context, found) -> None:
	# A code's outputs — Receive's and Match's.
	protocol, address, command, repeat = found
	context.set("protocol", protocol)
	context.set("address", address)
	context.set("command", command)
	context.set("code", "%s %s %s" % (protocol, hex_code(address, 4 if address > 0xFF else 2), hex_code(command)))
	context.set("repeat", repeat)


def number(value, default):
	# A code's address or command: typed ("0x45", "69") or bound (a number).
	if value is None:
		return default
	if isinstance(value, (int, float)):
		return int(value)
	text = str(value).strip().lower()
	if not text:
		return default
	try:
		return int(text, 16) if text.startswith("0x") else int(text)
	except ValueError:
		return None


def text(value, default: str) -> str:
	# A string/options config arrives as a str.
	return str(value) if value is not None else default


def clamp(value: float, low: float, high: float) -> float:
	return low if value < low else high if value > high else value


def hex_code(value: int, digits: int = 2) -> str:
	return "0x" + ("%0" + str(digits) + "X") % value
