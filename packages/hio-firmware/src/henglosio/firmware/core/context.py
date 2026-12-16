"""What every step of a board's script gets: ``ctx``."""

from __future__ import annotations

import os
import subprocess
import threading
from typing import IO, Any, Mapping, Optional, Sequence

from .board import FlashMethod
from .methods import METHODS
from .protocol import DriverError, DriverLink


class CommandFailed(Exception):
    """A command ``ctx.run`` ran exited with something other than 0."""

    def __init__(self, command: str, code: int) -> None:
        super().__init__(f"{command} exited with code {code}")
        self.command = command
        self.code = code


class Context:
    """What ``prepare`` gets — and, with more, ``build`` and ``flash``."""

    def __init__(self, link: DriverLink, *, micropython: str, cache: str, board: str, options: Mapping[str, str]) -> None:
        self._link = link
        # The MicroPython version the board's manifest says it runs.
        self.micropython = micropython
        # A folder kept between builds: sources, toolchains, build folders. What
        # prepare sets up must go here — the rest of the machine may not last.
        self.cache = cache
        # The board's package, as the machine sees it (read-only).
        self.board = board
        # The board's options: the workflow's values, or the defaults. prepare
        # gets only those with `scope: prepare`.
        self.options: Mapping[str, str] = dict(options)

    def log(self, data: str) -> None:
        """Reports output to the studio."""
        self._link.log(data)

    def run(self, command: str, args: Sequence[str] = (), *, env: Optional[Mapping[str, str]] = None, cwd: Optional[str] = None) -> None:
        """Runs a command of the machine, its output going to the log.

        No shell is involved, so an argument is never read as a command — for a
        pipeline, run ``bash -c``. Raises CommandFailed when it exits with
        anything but 0.
        """
        full_env = {**os.environ, "PYTHONUNBUFFERED": "1", **(env or {})}
        process = subprocess.Popen(
            [command, *args],
            cwd=cwd,
            env=full_env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        assert process.stdout is not None and process.stderr is not None
        readers = [threading.Thread(target=self._forward, args=(stream,), daemon=True) for stream in (process.stdout, process.stderr)]
        for reader in readers:
            reader.start()
        code = process.wait()
        for reader in readers:
            reader.join()
        if code != 0:
            raise CommandFailed(f"{command} {args[0] if args else ''}".strip(), code)

    def _forward(self, stream: IO[bytes]) -> None:
        # By chunk, not by line: a progress bar redraws its line with \r.
        while True:
            chunk = stream.read1(4096) if hasattr(stream, "read1") else stream.read(4096)
            if not chunk:
                return
            self._link.log(chunk.decode("utf-8", errors="replace"))


class BuildContext(Context):
    """What ``build`` gets."""

    def __init__(self, link: DriverLink, *, freeze_manifest: str, runtime_manifest: str, firmware_output: str, **base: Any) -> None:
        super().__init__(link, **base)
        # MicroPython's FROZEN_MANIFEST: the port's own frozen modules
        # ($(PORT_DIR)/boards/manifest.py) plus the runtime.
        self.freeze_manifest = freeze_manifest
        # A manifest with the runtime only — for a port with no
        # boards/manifest.py, or a board with a manifest of its own: include() it.
        self.runtime_manifest = runtime_manifest
        # Where to leave a firmware with the runtime frozen in. Left empty, the
        # runtime goes on the board's filesystem as .mpy files instead.
        self.firmware_output = firmware_output


class FlashContext(Context):
    """What ``flash`` gets."""

    def __init__(self, link: DriverLink, *, method: FlashMethod, baudrate: int, erase: bool, firmware: Optional[str] = None, **base: Any) -> None:
        super().__init__(link, **base)
        # The way the studio picked to write the firmware.
        self.method: FlashMethod = method
        # The speed to write at over serial, when the script names none.
        self.baudrate = baudrate
        # Whether to erase the flash first. False: the board's filesystem must survive.
        self.erase = erase
        # The image `build` made. None: write the board's stock MicroPython.
        self.firmware = firmware

    def send(self, method: FlashMethod, **options: Any) -> None:
        """Writes the firmware by ``method``, through the driver.

        Raises DriverError when the driver can't (``method_unsupported``: not
        the method the studio picked, or not one this runtime has).
        """
        spec = METHODS.get(method)
        if spec is None:
            raise DriverError("method_unsupported", f"no flash method {method!r} — one of {', '.join(METHODS)}")

        if method == "serial":
            options.setdefault("baudrate", self.baudrate)
        request = spec.request(options)

        id, answer = self._link.request(method, request)
        try:
            spec.write(self._link, id, answer, options)
        finally:
            # The write's own error is the one worth reporting: a release that
            # fails after it is the driver's to clean up when the step ends.
            try:
                self._link.release(id)
            except DriverError:
                pass
