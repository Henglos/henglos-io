# The IR component's Receiver (packages/library/components/IR) — edges fed
# through the pin's interrupt at the times a frame's timings put them, the
# clock faked.

import importlib
import os
import sys
import types

import pytest
from machine import Pin

_SRC = os.path.join(
	os.path.dirname(os.path.abspath(__file__)),
	"..", "..", "..", "library", "components", "IR", "src",
)

if "ir_component" not in sys.modules:
	package = types.ModuleType("ir_component")
	package.__path__ = [os.path.abspath(_SRC)]
	sys.modules["ir_component"] = package

ir = importlib.import_module("ir_component.ir")
protocols = importlib.import_module("ir_component.protocols")

_PIN = 15


class _Clock:
	def __init__(self) -> None:
		self.now = 1_000_000

	def ticks_us(self) -> int:
		return self.now

	def ticks_diff(self, a: int, b: int) -> int:
		return a - b


@pytest.fixture
def clock(monkeypatch):
	fake = _Clock()
	monkeypatch.setattr(ir, "time", types.SimpleNamespace(ticks_us=fake.ticks_us, ticks_diff=fake.ticks_diff))
	Pin.reset()
	return fake


def _light(clock: _Clock, timings, gap: int = 20_000) -> None:
	# After `gap` µs of quiet, the receiver's output through `timings` — low
	# during a mark — an edge where each one starts, and where the last ends.
	clock.now += gap
	level = 0
	for duration in timings:
		Pin.edge(_PIN, level)
		clock.now += duration
		level ^= 1
	Pin.edge(_PIN, level)


def _noise(clock: _Clock, count: int) -> None:
	for _ in range(count):
		clock.now += 300
		Pin.edge(_PIN, 0)
		clock.now += 150
		Pin.edge(_PIN, 1)


def test_a_frame_is_decoded_as_soon_as_its_bits_are_in(clock):
	rx = ir.Receiver(_PIN)
	_light(clock, protocols.nec_encode(0x00, 0x45))
	# No quiet after it waited for.
	assert rx.code() == ("nec", 0x00, 0x45, False)
	assert rx.code() is None


def test_noise_before_a_frame_does_not_hide_it(clock):
	rx = ir.Receiver(_PIN)
	_noise(clock, 40)                       # 80 edges, no quiet between them
	_light(clock, protocols.nec_encode(0x10, 0x22), gap=0)
	assert rx.code() == ("nec", 0x10, 0x22, False)


def test_a_full_ring_keeps_the_newest_edges(clock):
	rx = ir.Receiver(_PIN)
	_noise(clock, 400)                      # the ring goes round, more than once
	_light(clock, protocols.samsung_encode(0x07, 0x02))
	assert rx.code() == ("samsung", 0x07, 0x02, False)


def test_a_frame_half_way_in_waits_for_the_rest(clock):
	rx = ir.Receiver(_PIN)
	timings = protocols.nec_encode(0x00, 0x45)
	_light(clock, timings[:30])
	assert rx.code() is None
	# The rest: the level goes on from where the first half left it.
	level = 1
	for duration in timings[30:]:
		clock.now += duration
		Pin.edge(_PIN, level)
		level ^= 1
	assert rx.code() == ("nec", 0x00, 0x45, False)


def test_frames_that_came_meanwhile_are_taken_oldest_first(clock):
	rx = ir.Receiver(_PIN)
	_light(clock, protocols.nec_encode(0x00, 0x45))
	_light(clock, protocols.nec_repeat(), gap=40_000)
	_light(clock, protocols.nec_encode(0x00, 0x46), gap=100_000)
	assert rx.code() == ("nec", 0x00, 0x45, False)
	assert rx.code() == ("nec", 0x00, 0x45, True)
	assert rx.code() == ("nec", 0x00, 0x46, False)
	assert rx.code() is None


def test_a_repeat_with_no_code_before_it_is_skipped(clock):
	rx = ir.Receiver(_PIN)
	_light(clock, protocols.nec_repeat())
	_light(clock, protocols.nec_encode(0x01, 0x02), gap=40_000)
	assert rx.code() == ("nec", 0x01, 0x02, False)


def test_clear_forgets_what_came_before(clock):
	rx = ir.Receiver(_PIN)
	_light(clock, protocols.nec_encode(0x00, 0x45))
	rx.clear()
	assert rx.code() is None
	_light(clock, protocols.nec_encode(0x00, 0x46))
	assert rx.code() == ("nec", 0x00, 0x46, False)
