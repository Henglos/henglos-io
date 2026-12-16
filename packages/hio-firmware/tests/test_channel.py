"""The channel and the step's side of the protocol, over a pair of pipes."""

from __future__ import annotations

import base64
import json
import os
import threading
from typing import Any, Optional

import pytest

from henglosio.firmware.core.channel import Channel, ChannelClosed
from henglosio.firmware.core.protocol import DriverError, DriverLink


class FakeDriver:
    """The driver's end of two pipes: what the step sends, and what to send it."""

    def __init__(self) -> None:
        to_step_r, self._to_step_w = os.pipe()
        self._from_step_r, from_step_w = os.pipe()
        self.channel = Channel(os.fdopen(to_step_r, "rb"), os.fdopen(from_step_w, "wb"))
        self._in = os.fdopen(self._from_step_r, "rb")
        self._out = os.fdopen(self._to_step_w, "wb")

    def send(self, message: dict[str, Any]) -> None:
        self._out.write((json.dumps(message) + "\n").encode())
        self._out.flush()

    def receive(self) -> dict[str, Any]:
        return json.loads(self._in.readline())

    def close(self) -> None:
        self._out.close()


def started(driver: FakeDriver) -> DriverLink:
    link = DriverLink(driver.channel)
    driver.send({"type": "start", "protocol": 1, "step": "flash", "input": {}})
    link.read_start()
    return link


def test_one_message_per_line_whatever_it_holds() -> None:
    driver = FakeDriver()
    driver.channel.send({"type": "log", "data": "two\nlines"})
    assert driver.receive() == {"type": "log", "data": "two\nlines"}


def test_start_must_come_first() -> None:
    driver = FakeDriver()
    driver.send({"id": 1, "ok": True})
    with pytest.raises(DriverError) as error:
        DriverLink(driver.channel).read_start()
    assert error.value.id == "bad_start"


def test_a_request_gets_its_answer_and_skips_stale_ones() -> None:
    driver = FakeDriver()
    link = started(driver)

    def answer() -> None:
        request = driver.receive()
        driver.send({"id": 99, "ok": True, "connection": {"stale": True}})
        driver.send({"id": request["id"], "ok": True, "connection": {"volume": "E:"}})

    threading.Thread(target=answer).start()
    assert link.request("uf2", {"size": 1}) == (1, {"volume": "E:"})


def test_a_refusal_raises_with_the_drivers_id() -> None:
    driver = FakeDriver()
    link = started(driver)
    threading.Thread(target=lambda: driver.send({"id": driver.receive()["id"], "ok": False, "error": {"id": "device_unavailable", "message": "gone"}})).start()

    with pytest.raises(DriverError) as error:
        link.request("serial", {})
    assert error.value.id == "device_unavailable" and str(error.value) == "gone"


def test_bytes_go_to_the_connections_sink() -> None:
    driver = FakeDriver()
    link = started(driver)
    got: list[Optional[bytes]] = []
    done = threading.Event()

    def sink(data: Optional[bytes]) -> None:
        got.append(data)
        done.set()

    link.on_bytes(7, sink)
    driver.send({"type": "bytes", "id": 8, "data": base64.b64encode(b"not mine").decode()})
    driver.send({"type": "bytes", "id": 7, "data": base64.b64encode(b"\x00\xffboard").decode()})
    assert done.wait(5)
    assert got == [b"\x00\xffboard"]


def test_send_bytes_and_file_go_in_chunks() -> None:
    driver = FakeDriver()
    link = DriverLink(driver.channel)
    data = os.urandom(100_000)

    sender = threading.Thread(target=lambda: (link.send_bytes(3, data), link.file("firmware.bin", data), link.file("empty", b"")))
    sender.start()
    messages = [driver.receive() for _ in range(3 + 3 + 1)]
    sender.join()

    assert b"".join(base64.b64decode(m["data"]) for m in messages[:3] if m["type"] == "bytes") == data
    file = [m for m in messages if m["type"] == "file" and m["path"] == "firmware.bin"]
    assert [m["more"] for m in file] == [True, True, False]
    assert b"".join(base64.b64decode(m["data"]) for m in file) == data
    assert messages[-1] == {"type": "file", "path": "empty", "data": "", "more": False}


def test_a_driver_that_goes_away_fails_the_wait_and_ends_the_sinks() -> None:
    driver = FakeDriver()
    link = started(driver)
    ended = threading.Event()
    link.on_bytes(1, lambda data: ended.set() if data is None else None)

    threading.Thread(target=lambda: (driver.receive(), driver.close())).start()
    with pytest.raises(DriverError) as error:
        link.request("serial", {})
    assert error.value.id == "driver_gone"
    assert ended.wait(5)


def test_receive_on_a_closed_channel_raises() -> None:
    driver = FakeDriver()
    driver.close()
    with pytest.raises(ChannelClosed):
        driver.channel.receive()
