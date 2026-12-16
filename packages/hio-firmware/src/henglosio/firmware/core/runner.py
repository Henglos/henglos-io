"""Runs one step — what ``python -m henglosio.firmware`` does.

    python -m henglosio.firmware

No arguments: the driver started this process and sends what to run first,
on stdin — ``{"type": "start", "protocol": 1, "step": ..., "input": {...}}``
(see protocol.py and pipeline.py). Everything after goes over the same channel.

It exits 0 when the step did, 1 when it didn't — having sent an error saying
why — and 2 when there's no driver to tell.
"""

from __future__ import annotations

import os
import sys
import traceback
from typing import Any, Callable, Optional, Sequence

from .board import Step
from .channel import ChannelClosed, StdioChannel
from .context import CommandFailed
from .pipeline import Job, StepFailed, build, compile_modules, flash, prepare
from .protocol import DriverError, DriverLink

STEPS: dict[Step, Callable[[Job], Any]] = {
    "prepare": lambda job: {"mpy_cross": prepare(job, force=bool(job.input.get("force")))},
    "build": build,
    "flash": flash,
    "compile": compile_modules,
}


def run(link: DriverLink) -> int:
    """Reads ``start`` from the driver, runs the step it names and reports how it went."""
    step = "step"
    try:
        start = link.read_start()
        step = str(start.get("step"))
        function = STEPS.get(step)  # type: ignore[call-overload]
        if function is None:
            raise StepFailed("bad_step", f"no step {step!r} — one of {', '.join(STEPS)}")
        input = start.get("input")
        if not isinstance(input, dict):
            raise StepFailed("bad_input", "start's input must be an object")
        for key in ("board", "platform", "cache"):
            if not input.get(key):
                raise StepFailed("bad_input", f"start's input has no `{key}`")
        link.result(function(Job(link, input)))
        return 0
    except ChannelClosed as error:
        print(f"hio-firmware: the driver went away: {error}", file=sys.stderr)
        return 2
    except StepFailed as error:
        link.error(error.id, str(error))
    except DriverError as error:
        link.error(error.id, str(error))
    except CommandFailed as error:
        link.error(f"{step}_failed", str(error))
    except Exception as error:
        link.log(traceback.format_exc())
        link.error(f"{step}_failed", f"{type(error).__name__}: {error}")
    return 1


def main(argv: Optional[Sequence[str]] = None) -> int:
    """Runs the step and ends the process with its exit code — it doesn't return.

    os._exit, not a return: the thread reading the driver's messages may be
    blocked on stdin, and an interpreter shutting down around it aborts.
    """
    # The channel first: on stdio it takes stdout before anything prints.
    try:
        link = DriverLink(StdioChannel())
    except Exception as error:  # nowhere to report but stderr
        print(f"hio-firmware: can't open the channel to the driver: {error}", file=sys.stderr)
        return 2
    code = 2
    try:
        code = run(link)
    except OSError as error:  # the channel broke while reporting
        print(f"hio-firmware: lost the channel to the driver: {error}", file=sys.stderr)
    finally:
        try:
            link.close()
        except OSError:
            pass
        sys.stderr.flush()
        os._exit(code)
