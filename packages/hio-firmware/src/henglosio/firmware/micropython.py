"""MicroPython for a board's script: its source, its mpy-cross, its stock image.

What every board does the same way, whatever its port. What's the board's own —
the port and board, its SDK or toolchain (ESP-IDF, pico-sdk…), its config, the
port's build and the flash — stays in its script::

    from henglosio.firmware import micropython

    def prepare(ctx):
        source = micropython.checkout(ctx)
        ctx.run("make", ["-C", f"{source}/ports/rp2", "BOARD=RPI_PICO", "submodules"])
        return {"mpy_cross": micropython.mpy_cross(ctx, source)}

    def flash(ctx):
        image = ctx.firmware or micropython.stock(ctx, STOCK_URL)
        ...

A fork is the same call with its own ``repo`` and ``ref``: the checkout, and so
the mpy-cross, is the fork's.
"""

from __future__ import annotations

import hashlib
import os
import re
from typing import Callable, Optional, Sequence
from urllib.parse import urlsplit

from .core.context import Context
from .core.fetch import clone_once, download_once

REPO = "https://github.com/micropython/micropython.git"

# Runs a command — ctx.run, or a wrapper of it (in an SDK's environment…).
Run = Callable[[str, Sequence[str]], None]


def checkout(
    ctx: Context,
    *,
    repo: str = REPO,
    ref: Optional[str] = None,
    submodules: bool = False,
) -> str:
    """MicroPython's source in ctx.cache, cloned the first time. Returns its folder.

    ``ref`` defaults to the manifest's version's tag (``v`` + ctx.micropython).
    The folder is ``<cache>/micropython/<ref>`` — a ``repo`` other than
    MicroPython's own gets its own folder, so a fork and upstream at the same
    tag never share one. ``submodules`` clones all of them; most ports want only
    theirs, through ``make -C ports/<port> submodules``.
    """
    ref = ref or "v" + ctx.micropython
    name = _safe(ref) if repo == REPO else f"{_repo_slug(repo)}@{_safe(ref)}"
    dest = os.path.join(ctx.cache, "micropython", name)
    label = f"MicroPython {ref}" if repo == REPO else f"MicroPython {ref} from {repo}"
    return clone_once(ctx, repo, ref, dest, label=label, submodules=submodules)


def mpy_cross(ctx: Context, source: str, *, run: Optional[Run] = None, jobs: Optional[int] = None) -> str:
    """Builds the mpy-cross of the checkout ``source``; returns the executable.

    make is incremental: once built, it's next to nothing. ``run`` replaces
    ctx.run — for a port whose build needs an environment (ESP-IDF's export.sh),
    so mpy-cross is built in the same one.
    """
    folder = os.path.join(source, "mpy-cross")
    (run or ctx.run)("make", ["-C", folder, f"-j{jobs or os.cpu_count() or 1}"])
    return os.path.join(folder, "build", "mpy-cross")


def stock(ctx: Context, url: str) -> str:
    """A stock MicroPython image (micropython.org/download…), downloaded once to ctx.cache."""
    name = os.path.basename(urlsplit(url).path) or "firmware.bin"
    return download_once(ctx, url, os.path.join(ctx.cache, "firmware", name))


def _safe(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-") or "_"


def _repo_slug(repo: str) -> str:
    # https://github.com/me/micropython.git → github.com-micropython-<hash>: short
    # (paths deep inside .git must stay under Windows' MAX_PATH), and the hash
    # of the whole URL keeps two forks with the same name apart.
    parts = urlsplit(repo)
    name = re.sub(r"\.git$", "", parts.path.rstrip("/").rsplit("/", 1)[-1]) or "repo"
    digest = hashlib.sha1(repo.encode()).hexdigest()[:8]
    return _safe("-".join(p for p in (parts.netloc, name, digest) if p))
