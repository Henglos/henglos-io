"""The helpers a board's script fetches MicroPython with: clone_once,
download_once and henglosio.firmware.micropython."""

from __future__ import annotations

import http.server
import os
import subprocess
import threading
from pathlib import Path
from typing import Iterator, Sequence

import pytest

from henglosio.firmware import Context, DownloadFailed, clone_once, download_once, micropython


class FakeLink:
    def __init__(self) -> None:
        self.logs: list[str] = []

    def log(self, data: str) -> None:
        self.logs.append(data)


def make_ctx(tmp_path: Path) -> tuple[Context, FakeLink]:
    link = FakeLink()
    ctx = Context(link, micropython="1.29.0", cache=str(tmp_path / "cache"), board=str(tmp_path / "board"), options={})  # type: ignore[arg-type]
    return ctx, link


def git(cwd: Path, *args: str) -> None:
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *args], cwd=cwd, check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path: Path) -> str:
    """A repo with tag v1.29.0 (README says "1.29") and a branch fork (README says "fork")."""
    origin = tmp_path / "origin"
    origin.mkdir()
    git(origin, "init", "--quiet", "--initial-branch=master")
    (origin / "README").write_text("1.29")
    (origin / "mpy-cross").mkdir()
    (origin / "mpy-cross" / "Makefile").write_text("")
    git(origin, "add", ".")
    git(origin, "commit", "--quiet", "-m", "1.29")
    git(origin, "tag", "v1.29.0")
    git(origin, "checkout", "--quiet", "-b", "fork")
    (origin / "README").write_text("fork")
    git(origin, "commit", "--quiet", "-am", "fork")
    return origin.as_uri()


# ── clone_once ───────────────────────────────────────────────────────────────

def test_clone_once_clones_the_ref_and_then_leaves_it(tmp_path: Path, repo: str) -> None:
    ctx, link = make_ctx(tmp_path)
    dest = str(tmp_path / "out" / "src")

    assert clone_once(ctx, repo, "v1.29.0", dest, label="the thing") == dest
    assert (Path(dest) / "README").read_text() == "1.29"
    assert not os.path.exists(dest + ".partial")
    assert any("fetching the thing" in line for line in link.logs)

    (Path(dest) / "README").write_text("touched")
    clone_once(ctx, repo, "v1.29.0", dest)
    assert (Path(dest) / "README").read_text() == "touched"  # not cloned again


def test_clone_once_starts_over_after_a_cut_clone(tmp_path: Path, repo: str) -> None:
    ctx, _ = make_ctx(tmp_path)
    dest = tmp_path / "src"
    (Path(str(dest) + ".partial")).mkdir()
    (Path(str(dest) + ".partial") / "junk").write_text("")
    dest.mkdir()  # a folder with no .git: not a checkout

    clone_once(ctx, repo, "v1.29.0", str(dest))
    assert (dest / "README").read_text() == "1.29"
    assert not (dest / "junk").exists()


def test_clone_once_of_a_missing_ref_fails_and_leaves_nothing(tmp_path: Path, repo: str) -> None:
    from henglosio.firmware import CommandFailed

    ctx, _ = make_ctx(tmp_path)
    dest = tmp_path / "src"
    with pytest.raises(CommandFailed):
        clone_once(ctx, repo, "v9.9.9", str(dest))
    assert not dest.exists()


# ── download_once ────────────────────────────────────────────────────────────

@pytest.fixture
def server(tmp_path: Path) -> Iterator[str]:
    served = tmp_path / "served"
    served.mkdir()
    (served / "ESP32_GENERIC-v1.29.0.bin").write_bytes(b"\x00image")

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs) -> None:
            super().__init__(*args, directory=str(served), **kwargs)

        def log_message(self, *args) -> None:
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


def test_download_once_downloads_and_then_leaves_it(tmp_path: Path, server: str) -> None:
    ctx, link = make_ctx(tmp_path)
    dest = tmp_path / "out" / "image.bin"

    assert download_once(ctx, server + "/ESP32_GENERIC-v1.29.0.bin", str(dest)) == str(dest)
    assert dest.read_bytes() == b"\x00image"
    assert any("downloading" in line for line in link.logs)

    dest.write_bytes(b"kept")
    download_once(ctx, server + "/ESP32_GENERIC-v1.29.0.bin", str(dest))
    assert dest.read_bytes() == b"kept"


def test_download_once_of_a_missing_file_fails_and_leaves_nothing(tmp_path: Path, server: str) -> None:
    ctx, _ = make_ctx(tmp_path)
    dest = tmp_path / "out" / "image.bin"

    with pytest.raises(DownloadFailed, match="HTTP 404"):
        download_once(ctx, server + "/nope.bin", str(dest))
    assert list(dest.parent.iterdir()) == []


# ── micropython ──────────────────────────────────────────────────────────────

def test_checkout_defaults_to_the_manifests_version(tmp_path: Path, repo: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(micropython, "REPO", repo)  # MicroPython's own, as far as checkout knows
    ctx, link = make_ctx(tmp_path)

    source = micropython.checkout(ctx, repo=repo)
    assert source == os.path.join(ctx.cache, "micropython", "v1.29.0")
    assert (Path(source) / "README").read_text() == "1.29"
    assert any("MicroPython v1.29.0" in line for line in link.logs)


def test_a_fork_gets_its_own_folder(tmp_path: Path, repo: str) -> None:
    ctx, _ = make_ctx(tmp_path)

    source = micropython.checkout(ctx, repo=repo, ref="fork")
    assert Path(source).parent == Path(ctx.cache) / "micropython"
    assert Path(source).name.startswith("origin-") and Path(source).name.endswith("@fork")
    assert (Path(source) / "README").read_text() == "fork"

    # The same tag from the fork and from upstream: two folders.
    assert micropython.checkout(ctx, repo=repo) != os.path.join(ctx.cache, "micropython", "v1.29.0")


def test_mpy_cross_builds_through_the_given_run(tmp_path: Path) -> None:
    ctx, _ = make_ctx(tmp_path)
    calls: list[tuple[str, Sequence[str]]] = []

    exe = micropython.mpy_cross(ctx, "/src", run=lambda command, args: calls.append((command, list(args))), jobs=4)
    assert exe == os.path.join("/src", "mpy-cross", "build", "mpy-cross")
    assert calls == [("make", ["-C", os.path.join("/src", "mpy-cross"), "-j4"])]


def test_stock_lands_in_the_cache_by_its_name(tmp_path: Path, server: str) -> None:
    ctx, _ = make_ctx(tmp_path)

    image = micropython.stock(ctx, server + "/ESP32_GENERIC-v1.29.0.bin?x=1")
    assert image == os.path.join(ctx.cache, "firmware", "ESP32_GENERIC-v1.29.0.bin")
    assert Path(image).read_bytes() == b"\x00image"
