"""How MicroPython gets onto the ESP32 — run by the driver in the manifest's firmware.image."""

from __future__ import annotations

import filecmp
import os
import re
import shutil
from typing import Sequence

from henglosio.firmware import BuildContext, Context, FlashContext, PrepareResult, clone_once, micropython

# ── The board ────────────────────────────────────────────────────────────────
# MicroPython's port and board (its folder under ports/<port>/boards), and the
# chip as ESP-IDF and esptool name it. OFFSET is where the image starts in
# flash — the bootloader's place: 0x1000 on the classic ESP32, 0x0 on the S3/C3.
PORT = "esp32"
BOARD = "ESP32_GENERIC"
CHIP = "esp32"
OFFSET = "0x1000"

# The stock MicroPython, written when the board has no firmware of its own.
STOCK = "https://micropython.org/resources/firmware/ESP32_GENERIC-20260824-v1.29.0.bin"

# Appended to the board's mpconfigboard.h. MICROPY_PY_TSTRINGS on: MicroPython
# 1.29 lists its "string" module (t-strings) in the built-in module table
# whatever the board's feature level, but only builds it from FULL_FEATURES up
# (ESP32_GENERIC is EXTRA_FEATURES) — left off, the link fails on mp_module_string.
CONFIG_OVERRIDES = "\n".join([
    "",
    "// ── HenglosIO ──────────────────────────────────────────────────────────────",
    "#ifndef MICROPY_PY_TSTRINGS",
    "#define MICROPY_PY_TSTRINGS (1)",
    "#endif",
    "",
])

ESP_IDF_REPO = "https://github.com/espressif/esp-idf.git"


def prepare(ctx: Context) -> PrepareResult:
    """Once per MicroPython version (the driver runs it under the cache's lock,
    and only until it succeeds): the MicroPython checkout, ESP-IDF — the version
    MicroPython's CI uses — and its toolchain for the chip, all in ctx.cache, and
    the checkout's mpy-cross, which the runtime and the components are compiled
    with (the port's build uses it too)."""
    source = micropython.checkout(ctx)

    idf = idf_path(ctx, idf_version_for(source))
    ready = os.path.join(idf, f".hio-ready-{CHIP}")
    if not os.path.exists(ready):
        clone_once(ctx, ESP_IDF_REPO, os.path.basename(idf), idf, label=f"ESP-IDF {os.path.basename(idf)} (a few minutes)", submodules=True)
        ctx.log(f"[prepare] installing ESP-IDF's {CHIP} toolchain\n")
        ctx.run(os.path.join(idf, "install.sh"), [CHIP], env=idf_env(ctx))
        open(ready, "w").close()

    return {"mpy_cross": micropython.mpy_cross(ctx, source, run=lambda command, args: with_idf(ctx, idf, command, args))}


def build(ctx: BuildContext) -> None:
    """MicroPython with the runtime frozen in, so it runs from flash and the RAM
    is left to the workflow (a runtime loaded from .mpy files costs ~75 KB of an
    ESP32's ~110). Same version and layout as STOCK, so it's written at the same
    offset, and the board's filesystem stays. Incremental: only what changed
    compiles again."""
    source = micropython.checkout(ctx)
    version = idf_version_for(source)
    idf = idf_path(ctx, version)
    ctx.log(f"[firmware] MicroPython v{ctx.micropython} · {PORT}/{BOARD} · ESP-IDF {version}\n")

    jobs = f"-j{os.cpu_count() or 1}"
    port_dir = os.path.join(source, "ports", PORT)
    with_idf(ctx, idf, "make", ["-C", port_dir, f"BOARD={BOARD}", "submodules"])

    # No BUILD= here: a variable on make's command line reaches every sub-make,
    # and the port's CMake runs `make -C mpy-cross` — which would then build
    # mpy-cross in the port's folder, against the port's qstr headers (2-byte
    # hashes; mpy-cross's are 1-byte), and fail. The port's default,
    # build-<BOARD>, sits in the checkout, which is per version already.
    board_dir = stage_board(ctx.cache, ctx.micropython, os.path.join(port_dir, "boards", BOARD))
    with_idf(ctx, idf, "make", ["-C", port_dir, f"BOARD={BOARD}", f"BOARD_DIR={board_dir}", f"FROZEN_MANIFEST={ctx.freeze_manifest}", jobs])

    shutil.copyfile(os.path.join(port_dir, f"build-{BOARD}", "firmware.bin"), ctx.firmware_output)


def flash(ctx: FlashContext) -> None:
    """One esptool run, one connection: erase-flash and then write-flash would
    reset the chip in between, and the write has to bring it back into its
    bootloader through the tunnel — when that fails, the board is left erased.
    --erase-all erases within the same session, right before writing."""
    image = ctx.firmware or micropython.stock(ctx, STOCK)

    ctx.send("serial", baudrate=ctx.baudrate, write=lambda conn: ctx.run("esptool", [
        "--chip", CHIP,
        "--port", conn.url,
        "--baud", str(conn.baudrate),
        "write-flash",
        *(["--erase-all"] if ctx.erase else []),
        "-z", OFFSET, image,
    ]))


# ── Helpers ──────────────────────────────────────────────────────────────────

def idf_path(ctx: Context, version: str) -> str:
    """Where ESP-IDF ``version`` lives in the cache."""
    return os.path.join(ctx.cache, "esp-idf", version)


def idf_env(ctx: Context) -> dict[str, str]:
    """What ESP-IDF's install.sh and export.sh read: where its tools go, in the cache."""
    return {"IDF_TOOLS_PATH": os.path.join(ctx.cache, "espressif")}


def idf_version_for(source: str) -> str:
    """The ESP-IDF a MicroPython checkout builds with: its CI's newest (1.24+:
    the esp32 workflow's IDF_NEWEST_VER), the README's recommended one, or —
    older versions — what tools/ci.sh pins."""
    version = re.compile(r"v\d+\.\d+(\.\d+)?")

    def read(file: str) -> str:
        path = os.path.join(source, file)
        if not os.path.isfile(path):
            return ""
        with open(path, encoding="utf-8") as handle:
            return handle.read()

    def find(text: str, line: str) -> str | None:
        for candidate in text.splitlines():
            if re.search(line, candidate, re.IGNORECASE):
                match = version.search(candidate)
                if match:
                    return match.group(0)
        return None

    found = (find(read(".github/workflows/ports_esp32.yml"), r"IDF_NEWEST_VER:")
             or find(read("ports/esp32/README.md"), r"recommended version of ESP-IDF")
             or find(read("tools/ci.sh"), r"IDF_VER=v"))
    if not found:
        raise RuntimeError("Can't tell which ESP-IDF this MicroPython builds with.")
    return found


def with_idf(ctx: Context, idf: str, command: str, args: Sequence[str]) -> None:
    """Runs a command with ESP-IDF's environment (its export.sh) — the arguments
    go to bash as positional parameters, never as part of the script."""
    ctx.run("bash", ["-c", '. "$0/export.sh" > /dev/null && exec "$@"', idf, command, *args], env=idf_env(ctx))


def stage_board(cache: str, version: str, source: str) -> str:
    """The board's folder, copied into the cache with CONFIG_OVERRIDES appended
    to its mpconfigboard.h. Replaced only when it changed: new files would make
    the incremental build compile everything again."""
    target = os.path.join(cache, "boards", f"v{version}-{PORT}-{BOARD}")
    staged = f"{target}.staged"

    shutil.rmtree(staged, ignore_errors=True)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    shutil.copytree(source, staged)
    with open(os.path.join(staged, "mpconfigboard.h"), "a", encoding="utf-8") as config:
        config.write(CONFIG_OVERRIDES)

    if same_tree(staged, target):
        shutil.rmtree(staged, ignore_errors=True)
    else:
        shutil.rmtree(target, ignore_errors=True)
        os.rename(staged, target)
    return target


def same_tree(a: str, b: str) -> bool:
    """Whether two folders hold the same files with the same contents."""
    if not os.path.isdir(b):
        return False

    def files(root: str) -> list[str]:
        return sorted(os.path.relpath(os.path.join(folder, name), root) for folder, _, names in os.walk(root) for name in names)

    left, right = files(a), files(b)
    return left == right and all(filecmp.cmp(os.path.join(a, f), os.path.join(b, f), shallow=False) for f in left)
