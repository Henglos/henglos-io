"""Each way a board can be written — what ``ctx.send(name, **options)`` does.

``request`` picks what of the options goes to the driver; the driver answers
with how to reach the board, ``write`` writes through it, and the driver lets
go of it once that settles — whether the write worked or not. Everything goes
over the channel: the board's bytes too, so the machine needs no network to
the driver.

A new method: its entry here, and its handler on the driver's side.
"""

from __future__ import annotations

import os
import socket
import threading
from dataclasses import dataclass
from typing import Any, Callable, Optional

from .board import SerialConnection
from .protocol import CHUNK, DriverLink


@dataclass(frozen=True)
class FlashMethodSpec:
    # What of ctx.send's options goes to the driver in the request.
    request: Callable[[dict[str, Any]], dict[str, Any]]
    # Writes the firmware once the driver set the method up: (link, id, answer, options).
    write: Callable[[DriverLink, int, dict[str, Any], dict[str, Any]], None]


# ── serial ───────────────────────────────────────────────────────────────────

class SerialBridge:
    """A local TCP port whose connections reach the board, through the channel.

    The driver speaks RFC 2217 on the board's port; this passes each connection's
    bytes to it as ``bytes`` messages, and what it sends back to the connection —
    so a tool opens ``rfc2217://127.0.0.1:<port>`` as it would any RFC 2217 server.
    One connection at a time: a tool that reconnects gets the same port.
    """

    def __init__(self, link: DriverLink, id: int) -> None:
        self._link = link
        self._id = id
        self._lock = threading.Lock()
        self._connection: Optional[socket.socket] = None
        self._server = socket.create_server(("127.0.0.1", 0))
        self.url = f"rfc2217://127.0.0.1:{self._server.getsockname()[1]}"
        link.on_bytes(id, self._from_driver)
        threading.Thread(target=self._accept, name=f"hio-serial-{id}", daemon=True).start()

    def _from_driver(self, data: Optional[bytes]) -> None:
        with self._lock:
            connection = self._connection
        if connection is None:
            return  # nobody connected: what the board says now goes nowhere
        try:
            if data is None:
                connection.close()
            else:
                connection.sendall(data)
        except OSError:
            pass

    def _accept(self) -> None:
        while True:
            try:
                connection, _ = self._server.accept()
            except OSError:
                return  # closed
            connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            with self._lock:
                self._connection = connection
            try:
                while True:
                    data = connection.recv(CHUNK)
                    if not data:
                        break
                    self._link.send_bytes(self._id, data)
            except OSError:
                pass
            finally:
                with self._lock:
                    if self._connection is connection:
                        self._connection = None
                connection.close()

    def close(self) -> None:
        self._link.on_bytes(self._id, None)
        self._server.close()
        with self._lock:
            connection, self._connection = self._connection, None
        if connection is not None:
            try:
                connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            connection.close()


def _serial_request(options: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in options.items() if key != "write"}


def _serial_write(link: DriverLink, id: int, answer: dict[str, Any], options: dict[str, Any]) -> None:
    write = options.get("write")
    if not callable(write):
        raise TypeError('ctx.send("serial") needs write=, a function that writes through the connection')
    bridge = SerialBridge(link, id)
    try:
        write(SerialConnection(url=bridge.url, baudrate=int(answer.get("baudrate") or options.get("baudrate") or 460800)))
    finally:
        bridge.close()


# ── uf2 ──────────────────────────────────────────────────────────────────────

def _uf2_request(options: dict[str, Any]) -> dict[str, Any]:
    file = options.get("file")
    if not isinstance(file, str) or not os.path.isfile(file):
        raise FileNotFoundError(f'ctx.send("uf2") needs file=, the image to write — {file!r} isn\'t a file')
    request: dict[str, Any] = {"name": os.path.basename(file), "size": os.path.getsize(file)}
    if "timeoutMs" in options:
        # How long the driver waits for the drive to show up.
        request["timeoutMs"] = options["timeoutMs"]
    return request


def _uf2_write(link: DriverLink, id: int, answer: dict[str, Any], options: dict[str, Any]) -> None:
    # The driver writes what comes to the board's drive; the release that
    # follows is its cue that the file is whole — it answers once the board took it.
    with open(options["file"], "rb") as image:
        while True:
            chunk = image.read(CHUNK)
            if not chunk:
                break
            link.send_bytes(id, chunk)


METHODS: dict[str, FlashMethodSpec] = {
    # The serial port, as rfc2217://127.0.0.1:… — the machine's tools write through it:
    #   ctx.send("serial", baudrate=460800, write=lambda conn: ctx.run("esptool", ["--port", conn.url, ...]))
    "serial": FlashMethodSpec(request=_serial_request, write=_serial_write),
    # The UF2 drive: the file goes to the driver, which copies it there.
    #   ctx.send("uf2", file=image)
    "uf2": FlashMethodSpec(request=_uf2_request, write=_uf2_write),
}
