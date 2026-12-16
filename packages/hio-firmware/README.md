# hio-firmware

What a HenglosIO board's firmware script is written against, and what runs it
in the build machine (a Docker container, a local process, …).

```python
# scripts/firmware.py — the board manifest's firmware.script
from henglosio.firmware import BuildContext, Context, FlashContext, PrepareResult

def prepare(ctx: Context) -> PrepareResult:
    # sources and toolchains go in ctx.cache; ctx.run(command, args) runs a tool
    return {"mpy_cross": f"{ctx.cache}/micropython/mpy-cross/build/mpy-cross"}

def build(ctx: BuildContext) -> None:  # optional
    ...  # a firmware with the runtime frozen in (ctx.freeze_manifest) at ctx.firmware_output

def flash(ctx: FlashContext) -> None:
    if ctx.method == "uf2":
        ctx.send("uf2", file=image)
    else:
        ctx.send("serial", write=lambda conn: ctx.run("esptool", ["--port", conn.url, "--baud", str(conn.baudrate), ...]))
```

## Fetching MicroPython

What every board does the same way, whatever its port, is in
`henglosio.firmware.micropython` — fetched into `ctx.cache` once, through a
`.partial` folder or file, so one cut short starts over:

```python
from henglosio.firmware import micropython

def prepare(ctx):
    source = micropython.checkout(ctx)                  # <cache>/micropython/v<ctx.micropython>
    # source = micropython.checkout(ctx, repo=FORK, ref="my-branch")  — a fork: its own folder
    return {"mpy_cross": micropython.mpy_cross(ctx, source)}
    # in an SDK's environment: micropython.mpy_cross(ctx, source, run=lambda c, a: with_idf(ctx, c, a))

def flash(ctx):
    image = ctx.firmware or micropython.stock(ctx, "https://micropython.org/resources/firmware/….bin")
```

The rest — the port and board, its SDK, its config, the port's build, the
flash — is the board's. `clone_once(ctx, repo, ref, dest)` and
`download_once(ctx, url, dest)` are there for its own sources (ESP-IDF, pico-sdk…).

## Running

The driver injects this package into the build machine (a Docker container, a
local process…) and starts:

```
python -m henglosio.firmware
```

with no arguments: what to run comes first on stdin —
`{"type": "start", "protocol": 1, "step": "prepare|build|flash|compile", "input": {...}}` —
and everything after goes over the same stdin/stdout, one JSON message per
line (see `henglosio/firmware/core/protocol.py`). stdout is the channel's
alone: a `print` or a tool writing to it lands on stderr, as log. A serial
flash reaches the board through the channel too — `ctx.send("serial")` hands
the script `rfc2217://127.0.0.1:<port>`, a port in the machine — so the machine
needs no network to the driver.

Install it to write a board with its types; the driver brings its own copy.
