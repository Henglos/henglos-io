"""Fetching into the cache once: a git checkout, a download.

Both go through a ``.partial`` sibling and a rename, so a clone or a download
cut short is never mistaken for a finished one — the next run starts it again.
"""

from __future__ import annotations

import os
import shutil
import urllib.error
import urllib.request
from typing import Optional

from .context import Context


class DownloadFailed(Exception):
    """``download_once`` couldn't fetch its URL."""

    def __init__(self, url: str, reason: str) -> None:
        super().__init__(f"downloading {url} failed: {reason}")
        self.url = url
        self.reason = reason


def clone_once(
    ctx: Context,
    repo: str,
    ref: str,
    dest: str,
    *,
    label: Optional[str] = None,
    submodules: bool = False,
) -> str:
    """Clones ``ref`` (a tag or a branch) of ``repo`` into ``dest``, unless it's there already.

    Shallow, like a build needs it; ``submodules`` clones them too (shallow as
    well). Returns ``dest``.
    """
    if os.path.isdir(os.path.join(dest, ".git")):
        return dest

    ctx.log(f"[firmware] fetching {label or f'{repo} {ref}'}\n")
    partial = dest + ".partial"
    shutil.rmtree(partial, ignore_errors=True)
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    extra = ["--recursive", "--shallow-submodules"] if submodules else []
    ctx.run("git", ["clone", "--quiet", "--depth", "1", "--branch", ref, *extra, repo, partial])
    shutil.rmtree(dest, ignore_errors=True)  # a folder without .git: left by something else
    os.rename(partial, dest)
    return dest


def download_once(ctx: Context, url: str, dest: str) -> str:
    """Downloads ``url`` to the file ``dest``, unless it's there already. Returns ``dest``."""
    if os.path.isfile(dest):
        return dest

    ctx.log(f"[firmware] downloading {url}\n")
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    # Per process: flash runs outside the cache's lock, and two may download at once.
    partial = f"{dest}.{os.getpid()}.partial"
    try:
        with urllib.request.urlopen(url) as response, open(partial, "wb") as file:
            shutil.copyfileobj(response, file)
    except urllib.error.HTTPError as error:
        _remove(partial)
        raise DownloadFailed(url, f"HTTP {error.code}") from error
    except (urllib.error.URLError, OSError) as error:
        _remove(partial)
        raise DownloadFailed(url, str(getattr(error, "reason", error))) from error
    os.replace(partial, dest)
    return dest


def _remove(file: str) -> None:
    try:
        os.remove(file)
    except FileNotFoundError:
        pass
