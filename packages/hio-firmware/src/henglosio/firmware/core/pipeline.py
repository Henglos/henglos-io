"""What each step does around the board's script: prepare, build, flash, compile.

The platform is the runtime and has no code of its own; the board is the
MicroPython port. So this builds the runtime with the mpy-cross the board's
``prepare`` returns, has the board's ``build`` freeze it into a firmware when it
has one, and has its ``flash`` write it.

What a step works on comes in ``start``'s input, resolved by the driver — the
packages already validated, so nothing here reads a manifest::

    {
      "board":    {"path": "/workspace/packages/board", "name": "ESP32 Generic",
                   "script": "src/firmware.py", "micropython": "1.29.0",
                   "image": "henglosio/workbench-espressif:1.0.0",
                   "options": [{"key": "flash_size", "scope": "build"}]},
      "platform": {"path": "/workspace/packages/platform", "version": "3.0.0",
                   "packages": ["hio", "henglosio"], "files": ["main.py", "boot.py"]},
      "cache":    "/root/.cache/hio",
      "options":  {"flash_size": "4MB"},
      "flash":    {"method": "serial", "baudrate": 460800, "erase": true, "firmware": "<build id>" | null},
      "modules":  [{"name": "components/display/print.py", "source": "..."}]
    }
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from types import ModuleType
from typing import Any, Iterator, Mapping, Optional

from .context import BuildContext, Context, FlashContext
from .protocol import DriverLink

# What a build leaves for the driver (`file` messages, by these names).
BUILD_INFO = "build.json"          # every build: which mpy-cross built it — not installed
FIRMWARE_INFO = "firmware.json"    # the runtime frozen into a firmware: its build id
FIRMWARE_IMAGE = "firmware.bin"    # that firmware

# Where the runtime is laid out for MicroPython's freezer — a fixed path, so an
# incremental build sees the same manifest every time.
FREEZE_STAGE = os.path.join(tempfile.gettempdir(), "hio-freeze")


class StepFailed(Exception):
    """The step can't go on: ``id`` says why, for the driver."""

    def __init__(self, id: str, message: str) -> None:
        super().__init__(message)
        self.id = id


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read(path: str) -> bytes:
    with open(path, "rb") as file:
        return file.read()


def _write(path: str, data: bytes | str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as file:
        file.write(data.encode("utf-8") if isinstance(data, str) else data)


# ── The job ──────────────────────────────────────────────────────────────────

@dataclass
class Job:
    """A step's input, and the link to report on."""

    link: DriverLink
    input: Mapping[str, Any]
    _script: Optional[ModuleType] = field(default=None, repr=False)

    @property
    def board(self) -> Mapping[str, Any]:
        return self.input["board"]

    @property
    def platform(self) -> Mapping[str, Any]:
        return self.input["platform"]

    @property
    def cache(self) -> str:
        return str(self.input["cache"])

    @property
    def options(self) -> dict[str, str]:
        return {str(key): str(value) for key, value in (self.input.get("options") or {}).items()}

    def scoped_options(self, *scopes: str) -> dict[str, str]:
        """The options whose scope is one of ``scopes`` (an undeclared key counts as build), sorted."""
        declared = {str(option["key"]): str(option.get("scope") or "build") for option in self.board.get("options") or []}
        return {key: value for key, value in sorted(self.options.items()) if declared.get(key, "build") in scopes}

    def script_path(self) -> str:
        script = str(self.board["script"])
        if os.path.isabs(script) or ".." in script.replace("\\", "/").split("/"):
            raise StepFailed("bad_script", f"firmware.script must be inside the board's package, not {script}")
        path = os.path.join(str(self.board["path"]), script)
        if not os.path.isfile(path):
            raise StepFailed("bad_script", f"the board's firmware.script {script} isn't in {self.board['path']}")
        return path

    def script_hash(self) -> str:
        """The board's firmware script, hashed — a changed script prepares and builds again."""
        return _sha256(_read(self.script_path()))

    def script(self) -> ModuleType:
        """The board's firmware script, imported once — its folder on the path, for its own helpers."""
        if self._script is None:
            path = self.script_path()
            folder = os.path.dirname(os.path.abspath(path))
            if folder not in sys.path:
                sys.path.insert(0, folder)
            spec = importlib.util.spec_from_file_location("hio_board_firmware", path)
            if spec is None or spec.loader is None:
                raise StepFailed("bad_script", f"{self.board['script']} can't be imported")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            self._script = module
        return self._script

    def function(self, name: str, *, required: bool = True) -> Any:
        function = getattr(self.script(), name, None)
        if function is None:
            if required:
                raise StepFailed("bad_script", f"{self.board['script']} must define {name}(ctx)")
            return None
        if not callable(function):
            raise StepFailed("bad_script", f"{self.board['script']}: {name} isn't a function")
        return function

    def context(self, options: Mapping[str, str]) -> dict[str, Any]:
        """What every Context gets."""
        return {
            "micropython": str(self.board["micropython"]),
            "cache": self.cache,
            "board": str(self.board["path"]),
            "options": options,
        }

    def run(self, command: str, args: list[str]) -> None:
        Context(self.link, **self.context({})).run(command, args)


# ── The cache's lock ─────────────────────────────────────────────────────────

@contextlib.contextmanager
def cache_lock(cache: str) -> Iterator[None]:
    """Holds the cache's lock — flock, so it holds across the machines sharing
    the cache and goes with this process. Where there's none, it runs unlocked."""
    os.makedirs(cache, exist_ok=True)
    try:
        import fcntl
    except ImportError:
        yield
        return
    with open(os.path.join(cache, "firmware.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


# ── Prepare ──────────────────────────────────────────────────────────────────
# The board's prepare runs once for this script, its MicroPython and image and
# its `scope: prepare` options: what it returned is kept in a marker, written
# last (an interrupted prepare runs again), and used until then — unless the
# mpy-cross it named is gone.

def prepare(job: Job, force: bool = False) -> str:
    """Runs the board's ``prepare`` unless it already succeeded. Returns its mpy-cross."""
    with cache_lock(job.cache):
        return _prepare(job, force)


def _prepare(job: Job, force: bool) -> str:
    options = job.scoped_options("prepare")
    key = _sha256(json.dumps({
        "script": job.script_hash(),
        "micropython": job.board["micropython"],
        "image": job.board.get("image", ""),
        "options": options,
    }, sort_keys=True).encode())[:16]
    marker = os.path.join(job.cache, "prepared", f"{key}.json")

    if not force and os.path.isfile(marker):
        with open(marker, encoding="utf-8") as file:
            kept = json.load(file)
        mpy_cross = kept.get("mpy_cross")
        if isinstance(mpy_cross, str) and os.path.isfile(mpy_cross):
            return mpy_cross

    function = job.function("prepare")
    job.link.phase("prepare")
    job.link.log(f"[prepare] {job.board.get('name', 'the board')}'s environment, MicroPython {job.board['micropython']} — once; a first one may take a while\n")
    result = function(Context(job.link, **job.context(options)))

    mpy_cross = result.get("mpy_cross") if isinstance(result, dict) else None
    if not isinstance(mpy_cross, str) or not mpy_cross:
        raise StepFailed("bad_result", f"{job.board['script']}: prepare must return {{'mpy_cross': ...}} — the mpy-cross of the board's MicroPython")
    if not (os.path.isfile(mpy_cross) and os.access(mpy_cross, os.X_OK)):
        raise StepFailed("bad_result", f"{job.board['script']}: prepare returned mpy_cross {mpy_cross}, which isn't an executable there")

    _write(marker, json.dumps({"mpy_cross": mpy_cross}, indent=2))
    return mpy_cross


# ── The runtime ──────────────────────────────────────────────────────────────

def python_files(root: str, relative: str = "") -> Iterator[str]:
    """Every .py under ``root``, "/"-separated and relative to it — __pycache__ left out."""
    for entry in sorted(os.scandir(os.path.join(root, relative)), key=lambda e: e.name):
        if entry.name == "__pycache__":
            continue
        child = f"{relative}/{entry.name}" if relative else entry.name
        if entry.is_dir():
            yield from python_files(root, child)
        elif entry.name.endswith(".py"):
            yield child


def stage_runtime(platform: Mapping[str, Any], identity: str, stage: str = FREEZE_STAGE) -> str:
    """Lays the runtime's packages out in ``stage``, plus hio_build.py naming the
    build. Returns its id: a hash of ``identity`` and of everything that goes into
    the image, so an unchanged runtime isn't built (or flashed) again."""
    shutil.rmtree(stage, ignore_errors=True)
    digest = hashlib.sha256(identity.encode())

    for package in platform["packages"]:
        root = os.path.join(str(platform["path"]), package)
        if not os.path.isdir(root):
            raise StepFailed("bad_platform", f"the platform's runtime package {package}/ isn't in {platform['path']}")
        for file in python_files(root):
            source = _read(os.path.join(root, file))
            _write(os.path.join(stage, package, file), source)
            digest.update(f"\0{package}/{file}\0".encode())
            digest.update(source)
        # A package without __init__.py (henglosio, a namespace on the host) is a
        # regular one on the board — not relying on MicroPython's namespace support.
        init = os.path.join(stage, package, "__init__.py")
        if not os.path.exists(init):
            _write(init, "")

    build_id = digest.hexdigest()[:16]
    _write(os.path.join(stage, "hio_build.py"), "\n".join([
        "# Written by hio's build: which build of the runtime this firmware has",
        "# frozen in — the driver reads it to tell whether a Flash has anything to write.",
        f'BUILD_ID = "{build_id}"',
        "",
    ]))
    return build_id


def write_manifests(platform: Mapping[str, Any], stage: str = FREEZE_STAGE) -> tuple[str, str]:
    """The manifests the board's build freezes: the runtime alone, and the port's own modules plus it.

    Returns (runtime_manifest, freeze_manifest).
    """
    base = json.dumps(stage)
    runtime_manifest = os.path.join(stage, "runtime_manifest.py")
    _write(runtime_manifest, "\n".join([
        "# The HenglosIO runtime.",
        *(f"package({json.dumps(package)}, base_path={base})" for package in platform["packages"]),
        f'module("hio_build.py", base_path={base})',
        "",
    ]))
    freeze_manifest = os.path.join(stage, "manifest.py")
    _write(freeze_manifest, "\n".join([
        "# The port's own frozen modules (asyncio, requests…), plus the runtime.",
        'include("$(PORT_DIR)/boards/manifest.py")',
        f"include({json.dumps(runtime_manifest)})",
        "",
    ]))
    return runtime_manifest, freeze_manifest


# ── Build ────────────────────────────────────────────────────────────────────

def build(job: Job) -> dict[str, Any]:
    """Builds what the driver installs on the board, sent as ``file`` messages:

        build.json                   which mpy-cross built it (not installed)
        firmware.bin, firmware.json  the board's MicroPython with the runtime frozen
                                     in — when its script has a ``build``
        <package>/**.mpy             or else the runtime, for its filesystem
        main.py, boot.py…            the runtime's files, as they are

    All compiled with the mpy-cross the board's ``prepare`` returned.
    """
    platform = job.platform
    version = str(job.board["micropython"])

    mpy_cross = prepare(job)
    job.link.phase("build")
    mpy_cross_hash = _sha256(_read(mpy_cross))

    # What makes a firmware: `scope: runtime` options don't — they go to the board.
    identity = json.dumps({
        "version": version,
        "image": job.board.get("image", ""),
        "script": job.script_hash(),
        "mpy_cross": mpy_cross_hash,
        "options": job.scoped_options("prepare", "build"),
        "platform": platform.get("version", ""),
    }, sort_keys=True)
    build_id = stage_runtime(platform, identity)
    job.link.file(BUILD_INFO, json.dumps({"mpyCross": mpy_cross_hash, "micropython": version}, indent=2).encode())

    # ── Frozen into a firmware, when the board's script builds one ────────────
    function = job.function("build", required=False)
    cached = firmware_path(job.cache, build_id)

    if function is not None and os.path.isfile(cached):
        job.link.log(f"[build] firmware {build_id}: already built\n")
    elif function is not None:
        runtime_manifest, freeze_manifest = write_manifests(platform)
        partial = f"{cached}.partial"
        os.makedirs(os.path.dirname(cached), exist_ok=True)
        with contextlib.suppress(FileNotFoundError):
            os.remove(partial)
        with cache_lock(job.cache):
            job.link.log(f"[build] {job.board.get('name', 'the board')}'s firmware script, MicroPython {version}\n")
            function(BuildContext(
                job.link,
                freeze_manifest=freeze_manifest,
                runtime_manifest=runtime_manifest,
                firmware_output=partial,
                **job.context(job.options),
            ))
        # Renamed once complete: a cancelled build never counts as cached.
        if os.path.isfile(partial):
            os.replace(partial, cached)

    frozen = function is not None and os.path.isfile(cached)
    modules = 0

    if frozen:
        job.link.file(FIRMWARE_IMAGE, _read(cached))
        job.link.file(FIRMWARE_INFO, json.dumps({"buildId": build_id, "micropython": version, "image": FIRMWARE_IMAGE}, indent=2).encode())
        for package in platform["packages"]:
            modules += sum(1 for _ in python_files(os.path.join(FREEZE_STAGE, package)))
    else:
        # From the staged runtime, with its __init__.py files.
        with tempfile.TemporaryDirectory(prefix="hio-build-") as out:
            for package in platform["packages"]:
                for file in python_files(os.path.join(FREEZE_STAGE, package)):
                    name = f"{package}/{file}"
                    target = os.path.join(out, f"{name[:-3]}.mpy")
                    os.makedirs(os.path.dirname(target), exist_ok=True)
                    # -s: the path tracebacks show on the board, instead of the machine's.
                    job.run(mpy_cross, ["-o", target, "-s", name, os.path.join(FREEZE_STAGE, name)])
                    job.link.file(f"{name[:-3]}.mpy", _read(target))
                    modules += 1

    for file in platform.get("files") or []:
        job.link.file(str(file).replace("\\", "/"), _read(os.path.join(str(platform["path"]), file)))

    job.link.log(
        f"[build] runtime: {modules} modules frozen into MicroPython {version} ({job.board.get('name', 'the board')})\n" if frozen
        else f"[build] runtime: {modules} modules for MicroPython {version} ({job.board.get('name', 'the board')})\n"
    )
    return {"build_id": build_id, "frozen": frozen, "modules": modules}


def firmware_path(cache: str, build_id: str) -> str:
    """Where the firmware of build ``build_id`` is kept, in the cache."""
    return os.path.join(cache, "firmware", f"{build_id}.bin")


# ── Compile ──────────────────────────────────────────────────────────────────

def compile_modules(job: Job) -> dict[str, Any]:
    """Compiles ``input.modules`` with the board's mpy-cross — what a session
    installs on the board. A module that doesn't compile (a syntax error) is in
    ``errors``, not raised."""
    modules = job.input.get("modules") or []
    mpy_cross = prepare(job)
    job.link.phase("compile")
    result: dict[str, Any] = {"mpy_cross": _sha256(_read(mpy_cross)), "mpy": {}, "errors": {}}

    with tempfile.TemporaryDirectory(prefix="hio-compile-") as folder:
        for i, module in enumerate(modules):
            name = str(module["name"])
            source = os.path.join(folder, f"{i}.py")
            output = os.path.join(folder, f"{i}.mpy")
            _write(source, str(module["source"]))
            # -s: the path tracebacks show on the board.
            # stdin: never the channel's — a tool reading it would eat the driver's messages.
            process = subprocess.run([mpy_cross, "-o", output, "-s", name, source], stdin=subprocess.DEVNULL, capture_output=True)
            if process.returncode == 0 and os.path.isfile(output):
                result["mpy"][name] = base64.b64encode(_read(output)).decode("ascii")
            else:
                printed = (process.stdout + process.stderr).decode("utf-8", errors="replace").strip()
                result["errors"][name] = printed or f"mpy-cross exited with code {process.returncode}"
    return result


# ── Flash ────────────────────────────────────────────────────────────────────

def flash(job: Job) -> None:
    """Has the board's script write its MicroPython firmware — its stock one, or
    the one build ``flash.firmware`` made — by ``flash.method``, through the
    driver. The lock only while preparing: a flash holds a board, not the cache."""
    settings = job.input.get("flash") or {}
    method = settings.get("method")
    if method not in ("serial", "uf2"):
        raise StepFailed("bad_input", f"flash.method must be serial or uf2, not {method!r}")

    firmware: Optional[str] = None
    if settings.get("firmware"):
        firmware = firmware_path(job.cache, str(settings["firmware"]))
        if not os.path.isfile(firmware):
            raise StepFailed("firmware_missing", f"the firmware of build {settings['firmware']} isn't in this machine's cache — compile the workflow again")

    prepare(job)
    function = job.function("flash")
    job.link.phase("flash")
    function(FlashContext(
        job.link,
        method=method,
        baudrate=int(settings.get("baudrate") or 460800),
        erase=bool(settings.get("erase")),
        firmware=firmware,
        **job.context(job.options),
    ))
