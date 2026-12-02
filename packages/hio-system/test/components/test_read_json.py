# The HTTP component's Read JSON (packages/library/components/HTTP): each
# Pick row out of a JSON file, under its name — as big as the board's memory
# lets it be (http.budget: a quarter of what's free), read through, not loaded.

import asyncio
import gc
import importlib
import json
import os
import sys
import types

from henglosio.sdk import SUCCESS, FALLBACK, generate_id
from hio.system.core.Context import ActionContext, PipelineContext, decode_value
from hio.system.core.services.PacketCodec import Config, DataType

_SRC = os.path.join(
	os.path.dirname(os.path.abspath(__file__)),
	"..", "..", "..", "library", "components", "HTTP", "src",
)

if "http_component" not in sys.modules:
	package = types.ModuleType("http_component")
	package.__path__ = [os.path.abspath(_SRC)]
	sys.modules["http_component"] = package

read_json = importlib.import_module("http_component.read_json")

# ~25 KB: past the 512 B a value used to be held to.
_DOC = {"meta": {"total": 500}, "items": [{"sku": "A-%d" % i, "name": "item %d" % i} for i in range(500)]}


def _read(path: str, picks) -> "tuple[str, dict]":
	pipeline = PipelineContext()
	pipeline.merge(Config(generate_id("read json/file"), DataType.STRING, str(path).encode()))
	pipeline.merge(Config(generate_id("read json/pick"), DataType.LIST, json.dumps(picks).encode()))
	context = ActionContext(pipeline, {})
	action = read_json.ReadJsonAction()
	action.context = context
	output = asyncio.run(action.execute(context))
	return output, {result.config_id: decode_value(result) for result in context.results}


def test_a_big_pick_comes_out_whole(tmp_path):
	path = tmp_path / "big.json"
	path.write_text(json.dumps(_DOC))
	output, published = _read(path, [{"path": "items", "name": ""}, {"path": "meta.total", "name": "total"}])
	assert output == SUCCESS
	assert published[generate_id("items")] == _DOC["items"]
	assert published[generate_id("count")] == 500
	assert published[generate_id("total")] == 500


def test_past_the_memory_free_it_says_how_many_to_read_one_at_a_time(tmp_path, monkeypatch):
	# MicroPython's gc.mem_free(): the board with 4 KB free.
	monkeypatch.setattr(gc, "mem_free", lambda: 4000, raising=False)
	path = tmp_path / "big.json"
	path.write_text(json.dumps(_DOC))
	output, published = _read(path, [{"path": "items", "name": ""}, {"path": "items.7.sku", "name": "sku"}])
	assert output == FALLBACK
	assert published[generate_id("count")] == 500
	assert published[generate_id("items")] == ""
	assert published[generate_id("sku")] == "A-7"                    # the others still come
	error = published[generate_id("error")]
	assert error["code"] == "missing" and "items.0" in error["message"]
