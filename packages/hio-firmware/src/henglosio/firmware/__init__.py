"""henglosio.firmware — a board's firmware script, run in the build machine.

The types a board's ``firmware.script`` is written against (see core/board.py),
and what runs it: ``python -m henglosio.firmware``, started by the driver, which
talks to it over stdin/stdout (see core/protocol.py).
"""

from .core.board import FlashMethod, PrepareResult, SerialConnection, Step, Uf2Connection
from .core.context import BuildContext, CommandFailed, Context, FlashContext
from .core.fetch import DownloadFailed, clone_once, download_once
from .core.protocol import DriverError
from .core.runner import main
from . import micropython

__all__ = [
    "BuildContext",
    "CommandFailed",
    "Context",
    "DownloadFailed",
    "DriverError",
    "FlashContext",
    "FlashMethod",
    "PrepareResult",
    "SerialConnection",
    "Step",
    "Uf2Connection",
    "clone_once",
    "download_once",
    "main",
    "micropython",
]
