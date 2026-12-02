# Every Fallback says why: an "error" — { code, message } — in what the
# action published. The action's own (fail()), or the runtime's when it went
# out Fallback without one, raised, or couldn't run (a value that doesn't
# convert). It's handed on, so the action after Fallback can read it.

import asyncio
import json

from support import Host

from henglosio.sdk import HIOAction, action, FALLBACK, fail
from henglosio.sdk.core.identifier import generate_id
from hio.system.core.packets.ExecutePacket import ExecutePacket
from hio.system.core.services.PacketCodec import BindLink, DataType, OutputId

_ERROR = generate_id("error")


@action("err/says")
class _Says(HIOAction):
	async def execute(self, context):
		return self.fail("no_file", "Animation file not found: /a.pbm")


@action("err/helper")
class _Helper(HIOAction):
	async def execute(self, context):
		return fail(context, "busy", "Busy")


@action("err/silent")
class _Silent(HIOAction):
	async def execute(self, context):
		return FALLBACK


@action("err/raises")
class _Raises(HIOAction):
	async def execute(self, context):
		raise ValueError("boom")


@action("err/fine")
class _Fine(HIOAction):
	async def execute(self, context):
		context.set("text", "abc")
		return None


@action("err/next")
class _Next(HIOAction):
	# What the action after Fallback is handed.
	async def execute(self, context):
		context.set("seen", context.get("error"))
		return None


def _execute(frame_id: int, name: str, binds=()) -> bytes:
	packet = ExecutePacket(frame_id)
	packet.action_id = generate_id(name)
	packet.binds = list(binds)
	return packet.encode()


async def _error_of(host, frame_id: int, name: str, binds=()):
	host.send(_execute(frame_id, name, binds))
	answer = await host.response(frame_id)
	assert answer.id == OutputId.FALLBACK
	return json.loads(answer.configs[_ERROR])


def test_the_action_says_why():
	async def go():
		async with Host() as host:
			assert await _error_of(host, 1, "err/says") == {"code": "no_file", "message": "Animation file not found: /a.pbm"}
			assert await _error_of(host, 2, "err/helper") == {"code": "busy", "message": "Busy"}
	asyncio.run(go())


def test_a_fallback_without_a_reason_gets_one():
	async def go():
		async with Host() as host:
			assert (await _error_of(host, 1, "err/silent"))["code"] == "failed"
			raised = await _error_of(host, 2, "err/raises")
			assert raised["code"] == "exception" and "boom" in raised["message"]
	asyncio.run(go())


def test_a_value_that_does_not_convert_says_so():
	async def go():
		async with Host() as host:
			host.send(_execute(1, "err/fine"))
			await host.response(1)
			got = await _error_of(host, 2, "err/fine", [BindLink(generate_id("fine/level"), generate_id("text"), DataType.INTEGER)])
			assert got["code"] == "conversion" and "abc" in got["message"]
	asyncio.run(go())


def test_success_publishes_no_error():
	async def go():
		async with Host() as host:
			host.send(_execute(1, "err/fine"))
			assert _ERROR not in (await host.response(1)).configs
	asyncio.run(go())


def test_the_error_is_handed_to_the_next_action():
	async def go():
		async with Host() as host:
			await _error_of(host, 1, "err/silent")
			host.send(_execute(2, "err/next"))
			seen = json.loads((await host.response(2)).configs[generate_id("seen")])
			assert seen["code"] == "failed"
	asyncio.run(go())
