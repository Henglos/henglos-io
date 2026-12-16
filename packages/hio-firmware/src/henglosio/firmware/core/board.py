"""What a board's firmware script is written against.

A board's ``firmware.script`` (its manifest) is a Python module with three
functions, run in the build machine (any runtime the driver has: a Docker
container, a local process…) by ``python -m henglosio.firmware``::

    from henglosio.firmware import BuildContext, Context, FlashContext, PrepareResult

    def prepare(ctx: Context) -> PrepareResult:
        ...  # sources and toolchains, in ctx.cache
        return {"mpy_cross": f"{ctx.cache}/micropython/mpy-cross/build/mpy-cross"}

    def build(ctx: BuildContext) -> None:      # optional
        ...  # a firmware with the runtime frozen in, at ctx.firmware_output

    def flash(ctx: FlashContext) -> None:
        if ctx.method == "uf2":
            ctx.send("uf2", file=image)
        else:
            ctx.send("serial", write=lambda conn: ctx.run("esptool", ["--port", conn.url, ...]))

The firmware must keep MicroPython's REPL on the serial port (it's how the
driver installs the runtime) and match the manifest's ``firmware.micropython``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, TypedDict

# How a board's firmware can be written — its manifest's `firmware.methods`.
FlashMethod = Literal["serial", "uf2"]

# Each step the driver runs: the board's script's three, and compile — the
# components' modules, with the board's mpy-cross.
Step = Literal["prepare", "build", "flash", "compile"]


class PrepareResult(TypedDict):
    """What a board's ``prepare`` returns."""

    # The mpy-cross executable of the board's MicroPython, in ctx.cache — what
    # the runtime and the components are compiled with (its own, so a fork's
    # bytecode always matches). E.g. MicroPython's mpy-cross/build/mpy-cross.
    mpy_cross: str


@dataclass(frozen=True)
class SerialConnection:
    """The board's serial port, lent by the driver for ``ctx.send("serial")``."""

    # rfc2217://127.0.0.1:… — opened by the tools as they are (esptool --port
    # <url>). A port in this machine whose bytes go to the driver over the
    # channel, and from it to the board: whatever the runtime, no network.
    url: str
    baudrate: int


@dataclass(frozen=True)
class Uf2Connection:
    """The board's UF2 drive, once the driver wrote the file to it."""

    # Where the drive is mounted, on the driver's side — for the log.
    volume: str
