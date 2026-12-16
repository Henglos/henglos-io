"""What passes between the step and the driver, over the channel (protocol 1).

From the driver, first and once — what to run, with what:

    {"type": "start", "protocol": 1, "step": "prepare" | "build" | "flash" | "compile", "input": {...}}

From the step:

    {"type": "log", "data": "..."}                         output, as it comes
    {"type": "phase", "phase": "prepare" | "build" | "flash" | "compile"}
    {"type": "request", "id": 1, "method": "serial", "options": {...}}
    {"type": "release", "id": 1}                           what request 1 set up, let go
    {"type": "bytes", "id": 1, "data": "<base64>"}         through what request 1 set up
    {"type": "file", "path": "hio/x.mpy", "data": "<base64>", "more": false}
                                                           the build's output, in chunks
    {"type": "result", "value": {...}}                     what the step returned
    {"type": "error", "id": "prepare_failed", "message": "..."}

From the driver, an answer to each request and release, by its id — and, for
a serial connection, what the board sent:

    {"id": 1, "ok": true, "connection": {...}}
    {"id": 1, "ok": false, "error": {"id": "device_unavailable", "message": "..."}}
    {"type": "bytes", "id": 1, "data": "<base64>"}

The error ids are the driver's: method_unsupported, device_unavailable,
bad_request, not_found.
"""

from __future__ import annotations

import base64
import threading
from typing import Any, Callable, Optional

from .channel import Channel, ChannelClosed, Message

PROTOCOL = 1

# Raw bytes per `bytes` / `file` message: 64 KB once in base64 — small enough
# that a file never holds a serial connection's bytes up for long.
CHUNK = 48 * 1024

# Takes what the driver sent through a connection — None once the driver is gone.
Sink = Callable[[Optional[bytes]], None]


class DriverError(Exception):
    """The driver couldn't do what was asked: ``id`` says what, the message why."""

    def __init__(self, id: str, message: str) -> None:
        super().__init__(message)
        self.id = id


class DriverLink:
    """The step's side of the protocol. Every method is safe from several threads.

    Once ``start`` is read, a thread reads the rest of what the driver sends:
    answers go to the request waiting for them, ``bytes`` to the connection's sink.
    """

    def __init__(self, channel: Channel) -> None:
        self._channel = channel
        self._next_id = 1
        self._condition = threading.Condition()
        self._waiting: set[int] = set()
        self._answers: dict[int, Message] = {}
        self._sinks: dict[int, Sink] = {}
        self._gone: Optional[str] = None

    # ── Reading ──────────────────────────────────────────────────────────────

    def read_start(self) -> Message:
        """The driver's ``start`` — the first thing it sends. Then reads the rest in the background."""
        message = self._channel.receive()
        if message.get("type") != "start":
            raise DriverError("bad_start", f"the driver sent {message.get('type')!r} first, not start")
        if message.get("protocol") != PROTOCOL:
            raise DriverError("bad_protocol", f"the driver speaks protocol {message.get('protocol')!r}, this step {PROTOCOL}")
        threading.Thread(target=self._read, name="hio-driver-link", daemon=True).start()
        return message

    def _read(self) -> None:
        while True:
            try:
                message = self._channel.receive()
            except (ChannelClosed, OSError, ValueError) as error:
                self._lost(str(error))
                return

            id = message.get("id")
            if message.get("type") == "bytes":
                with self._condition:
                    sink = self._sinks.get(id) if isinstance(id, int) else None
                if sink is not None:
                    sink(base64.b64decode(message.get("data") or ""))
                continue

            with self._condition:
                # An answer to anything else is stale (a request given up on): skipped.
                if id in self._waiting:
                    self._answers[id] = message
                    self._condition.notify_all()

    def _lost(self, reason: str) -> None:
        with self._condition:
            self._gone = reason
            sinks = list(self._sinks.values())
            self._condition.notify_all()
        for sink in sinks:
            sink(None)

    # ── Sending ──────────────────────────────────────────────────────────────

    def log(self, data: str) -> None:
        if data:
            self._channel.send({"type": "log", "data": data})

    def phase(self, phase: str) -> None:
        self._channel.send({"type": "phase", "phase": phase})

    def result(self, value: Any) -> None:
        self._channel.send({"type": "result", "value": value})

    def error(self, id: str, message: str) -> None:
        self._channel.send({"type": "error", "id": id, "message": message})

    def file(self, path: str, data: bytes) -> None:
        """Hands the driver a file of the step's output, at ``path`` (relative, "/"-separated)."""
        for start in range(0, max(len(data), 1), CHUNK):
            chunk = data[start:start + CHUNK]
            self._channel.send({
                "type": "file",
                "path": path,
                "data": base64.b64encode(chunk).decode("ascii"),
                "more": start + CHUNK < len(data),
            })

    def send_bytes(self, id: int, data: bytes) -> None:
        """Sends ``data`` through what request ``id`` set up."""
        for start in range(0, len(data), CHUNK):
            chunk = data[start:start + CHUNK]
            self._channel.send({"type": "bytes", "id": id, "data": base64.b64encode(chunk).decode("ascii")})

    def on_bytes(self, id: int, sink: Optional[Sink]) -> None:
        """Has what the driver sends through connection ``id`` go to ``sink`` (None: dropped)."""
        with self._condition:
            if sink is None:
                self._sinks.pop(id, None)
            else:
                self._sinks[id] = sink

    # ── Requests ─────────────────────────────────────────────────────────────

    def request(self, method: str, options: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        """Asks the driver to set ``method`` up. Returns its id and the connection it answered."""
        with self._condition:
            id = self._next_id
            self._next_id += 1
        answer = self._ask(id, {"type": "request", "id": id, "method": method, "options": options})
        return id, answer.get("connection") or {}

    def release(self, id: int) -> None:
        """Has the driver let go of what request ``id`` set up."""
        try:
            self._ask(id, {"type": "release", "id": id})
        finally:
            self.on_bytes(id, None)

    def _ask(self, id: int, message: Message) -> Message:
        with self._condition:
            self._waiting.add(id)
        try:
            self._channel.send(message)
            with self._condition:
                while id not in self._answers and self._gone is None:
                    self._condition.wait()
                answer = self._answers.pop(id, None)
                if answer is None:
                    raise DriverError("driver_gone", f"no answer from the driver: {self._gone}")
        finally:
            with self._condition:
                self._waiting.discard(id)

        if answer.get("ok"):
            return answer
        error: Optional[dict[str, Any]] = answer.get("error")
        raise DriverError(
            str((error or {}).get("id", "driver_error")),
            str((error or {}).get("message", "the driver refused, saying nothing")),
        )

    def close(self) -> None:
        self._channel.close()
