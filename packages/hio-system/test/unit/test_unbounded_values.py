# No cap on what a run holds but the memory: as many values as the actions
# publish, each as big as it is. What the wire can't carry to the studio is
# left out of the RESPONSE — and said (OMITTED_ID) — while the board keeps it
# for the next action. The memory running out is a Fallback, error "memory".

import asyncio
import json
import struct

from support import Host

from henglosio.sdk import HIOAction, action
from henglosio.sdk.core.identifier import generate_id
from hio.system.core.Context import PipelineContext, ScriptContext
from hio.system.core.GlobalVariables import GlobalVariables
from hio.system.core.packets.ExecutePacket import ExecutePacket
from hio.system.core.services.PacketCodec import (
	CodeLink, DataType, MAX_DATA_BUFFER, OMITTED_ID, OutputId,
)
from hio.system.core.services.ScriptEngine import ScriptEngine

_ERROR = generate_id("error")


@action("big/many")
class _Many(HIOAction):
	async def execute(self, context):
		for index in range(40):
			context.set("v%d" % index, index)
		return None


@action("big/sum")
class _Sum(HIOAction):
	async def execute(self, context):
		context.set("total", sum(context.get("v%d" % index) or 0 for index in range(40)))
		return None


@action("big/large")
class _Large(HIOAction):
	async def execute(self, context):
		context.set("blob", "x" * 3000)
		context.set("small", 7)
		return None


@action("big/length")
class _Length(HIOAction):
	async def execute(self, context):
		context.set("length", len(context.get("blob") or ""))
		return None


@action("big/oom")
class _OutOfMemory(HIOAction):
	async def execute(self, context):
		raise MemoryError()


def _execute(frame_id: int, name: str) -> bytes:
	packet = ExecutePacket(frame_id)
	packet.action_id = generate_id(name)
	return packet.encode()


def _omitted(entry: bytes) -> dict:
	# OMITTED_ID's entry: CONFIG_ID(16) + size(32) each.
	return {
		struct.unpack_from("<H", entry, at)[0]: struct.unpack_from("<I", entry, at + 2)[0]
		for at in range(0, len(entry), 6)
	}


def test_more_values_than_the_old_cap_all_reach_the_next_action():
	async def go():
		async with Host() as host:
			host.send(_execute(1, "big/many"))
			assert (await host.response(1)).id == OutputId.SUCCESS
			host.send(_execute(2, "big/sum"))
			answer = await host.response(2)
			assert struct.unpack("<i", answer.configs[generate_id("total")])[0] == sum(range(40))
	asyncio.run(go())


def test_a_value_too_big_for_the_wire_is_kept_on_the_board_and_said():
	async def go():
		async with Host() as host:
			host.send(_execute(1, "big/large"))
			answer = await host.response(1)
			assert generate_id("blob") not in answer.configs
			assert struct.unpack("<i", answer.configs[generate_id("small")])[0] == 7   # the one after it still goes
			assert _omitted(answer.configs[OMITTED_ID]) == {generate_id("blob"): 3000}

			host.send(_execute(2, "big/length"))
			assert struct.unpack("<i", (await host.response(2)).configs[generate_id("length")])[0] == 3000
	asyncio.run(go())


def test_running_out_of_memory_is_a_fallback_that_says_so():
	async def go():
		async with Host() as host:
			host.send(_execute(1, "big/oom"))
			answer = await host.response(1)
			assert answer.id == OutputId.FALLBACK
			assert json.loads(answer.configs[_ERROR])["code"] == "memory"
	asyncio.run(go())


def test_a_script_may_return_more_than_a_value_used_to_hold():
	engine = ScriptEngine(4)
	config = engine.evaluate(CodeLink(generate_id("x/text"), DataType.STRING, b'return "y" * 2000'), ScriptContext(PipelineContext(), GlobalVariables(0)))
	assert config is not None and len(config.data) == 2000 > MAX_DATA_BUFFER
