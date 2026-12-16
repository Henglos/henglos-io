"""How MicroPython gets onto the Raspberry Pi Pico — run by the driver in the manifest's firmware.image."""

from __future__ import annotations

import os
import shutil

from henglosio.firmware import BuildContext, Context, FlashContext, PrepareResult, micropython

# ── The board ────────────────────────────────────────────────────────────────
# MicroPython's port and board (its folder under ports/<port>/boards).
PORT = "rp2"
BOARD = "RPI_PICO"

# The stock MicroPython for the Pico, written when the board has no firmware of
# its own — same version as the manifest's firmware.micropython. Written by UF2:
# the Pico shows a drive (RPI-RP2) in its bootloader.
STOCK = "https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2"


def jobs() -> str:
    """As many make jobs as the machine has cores."""
    return f"-j{os.cpu_count() or 1}"


def prepare(ctx: Context) -> PrepareResult:
    """Once per MicroPython version (the driver runs it under the cache's lock,
    and only until it succeeds), all in ctx.cache: MicroPython's checkout, the
    rp2 port's submodules (the pico-sdk…), and its mpy-cross — what the runtime
    and the components are compiled with (the port's build uses it too)."""
    source = micropython.checkout(ctx)

    ctx.log(f"[prepare] the {PORT} port's submodules (pico-sdk…)\n")
    ctx.run("make", ["-C", os.path.join(source, "ports", PORT), f"BOARD={BOARD}", "submodules"])

    return {"mpy_cross": micropython.mpy_cross(ctx, source)}


def build(ctx: BuildContext) -> None:
    """MicroPython with the runtime frozen in, so it runs from flash and the RAM
    is left to the workflow. Same version and layout as STOCK, so the board's
    filesystem stays. Incremental: only what changed compiles again."""
    source = micropython.checkout(ctx)
    port_dir = os.path.join(source, "ports", PORT)
    ctx.log(f"[firmware] MicroPython v{ctx.micropython} · {PORT}/{BOARD}\n")

    # No BUILD= here: a variable on make's command line reaches every sub-make,
    # mpy-cross's too. The port's default, build-<BOARD>, sits in the checkout,
    # which is per version already.
    ctx.run("make", ["-C", port_dir, f"BOARD={BOARD}", f"FROZEN_MANIFEST={ctx.freeze_manifest}", jobs()])

    shutil.copyfile(os.path.join(port_dir, f"build-{BOARD}", "firmware.uf2"), ctx.firmware_output)


def flash(ctx: FlashContext) -> None:
    """ctx.firmware (build's, the runtime frozen in) — or the stock one — by UF2:
    the driver copies it to the Pico's drive, and the Pico restarts into it. UF2
    can't erase the flash first (ctx.erase): the filesystem stays where it was."""
    if ctx.method != "uf2":
        raise RuntimeError("The Raspberry Pi Pico is written by UF2 only.")

    image = ctx.firmware or micropython.stock(ctx, STOCK)
    ctx.send("uf2", file=image)
