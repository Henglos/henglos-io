"""The line between the step, in the build machine, and the driver.

One JSON object per line: the step's on this process's stdout, the driver's on
its stdin. Whatever the runtime (a Docker container, a local process), the
driver started this process and holds both ends — so there's nothing to
configure and no network to cross.

stdout is the channel's alone: everything else printed goes to stderr, which
the driver keeps as a log (see StdioChannel).
"""

from __future__ import annotations

import json
import os
import sys
import threading
from typing import Any, BinaryIO

Message = dict[str, Any]


class ChannelClosed(Exception):
    """The driver's end went away."""


def _decode(line: bytes) -> Message:
    message = json.loads(line.decode("utf-8"))
    if not isinstance(message, dict):
        raise ValueError(f"the driver sent {type(message).__name__}, not an object")
    return message


def _encode(message: Message) -> bytes:
    # One line, whatever it holds: json.dumps escapes newlines inside strings.
    return json.dumps(message, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class Channel:
    """Newline-delimited JSON over a pair of byte streams. ``send`` is safe from several threads."""

    def __init__(self, reader: BinaryIO, writer: BinaryIO) -> None:
        self._reader = reader
        self._writer = writer
        self._lock = threading.Lock()

    def send(self, message: Message) -> None:
        data = _encode(message) + b"\n"
        with self._lock:
            self._writer.write(data)
            self._writer.flush()

    def receive(self) -> Message:
        """Blocks until the driver sends one. Raises ChannelClosed when it can't any more."""
        while True:
            line = self._reader.readline()
            if not line:
                raise ChannelClosed("the driver closed the channel")
            line = line.strip()
            if line:
                return _decode(line)

    def close(self) -> None:
        try:
            self._writer.close()
        except OSError:
            pass


class StdioChannel(Channel):
    """The process's own stdin and stdout.

    The real stdout is kept for the channel, and file descriptor 1 is pointed at
    stderr: a print, a library writing to fd 1 or a tool started without the
    context's run() all end up as log — none can put a line on the channel.
    """

    def __init__(self) -> None:
        sys.stdout.flush()
        out = os.fdopen(os.dup(1), "wb", buffering=0)
        os.dup2(2, 1)
        sys.stdout = sys.stderr
        super().__init__(sys.stdin.buffer, out)
