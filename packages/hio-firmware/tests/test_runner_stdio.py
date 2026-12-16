"""python -m henglosio.firmware over stdio, with a fake driver answering it."""

from __future__ import annotations

import base64
import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path
from typing import Any, Callable, Optional

SRC = Path(__file__).resolve().parents[1] / "src"

Answer = Callable[[dict[str, Any]], Optional[dict[str, Any]]]
# What the fake driver sends back through a connection, for what came through it.
Echo = Callable[[bytes], bytes]


def fake_mpy_cross(folder: Path) -> str:
    """An mpy-cross that writes b"M\\x06" + the -s name, and fails on a source holding SYNTAX ERROR."""
    script = folder / "fake_mpy_cross.py"
    script.write_text(textwrap.dedent("""
        import sys
        args = sys.argv[1:]
        out, name, source = args[args.index("-o") + 1], args[args.index("-s") + 1], args[-1]
        text = open(source, encoding="utf-8").read()
        if "SYNTAX ERROR" in text:
            print(f"{name}: SyntaxError: invalid syntax", file=sys.stderr)
            sys.exit(1)
        open(out, "wb").write(b"M\\x06" + name.encode())
    """))
    if os.name == "nt":
        wrapper = folder / "mpy-cross.cmd"
        wrapper.write_text(f'@"{sys.executable}" "{script}" %*\n')
    else:
        wrapper = folder / "mpy-cross"
        wrapper.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')
        wrapper.chmod(0o755)
    return str(wrapper)


def make_input(tmp_path: Path, script: str, extra: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    board = tmp_path / "board"
    (board / "src").mkdir(parents=True, exist_ok=True)
    (board / "src" / "firmware.py").write_text(textwrap.dedent(script))

    platform = tmp_path / "platform"
    (platform / "hio" / "core").mkdir(parents=True, exist_ok=True)
    (platform / "hio" / "__init__.py").write_text("")
    (platform / "hio" / "core" / "loop.py").write_text("def run(): pass\n")
    (platform / "main.py").write_bytes(b"import hio\n")

    (tmp_path / "tools").mkdir(exist_ok=True)
    return {
        "board": {
            "path": str(board),
            "name": "Test Board",
            "script": "src/firmware.py",
            "micropython": "1.29.0",
            "image": "test/image:1",
            "options": [{"key": "variant", "scope": "build"}],
        },
        "platform": {"path": str(platform), "version": "3.0.0", "packages": ["hio"], "files": ["main.py"]},
        "cache": str(tmp_path / "cache"),
        "options": {"variant": "spiram"},
        "mpy": fake_mpy_cross(tmp_path / "tools"),
        **(extra or {}),
    }


def run(
    tmp_path: Path,
    step: str,
    script: str,
    extra: Optional[dict[str, Any]] = None,
    answer: Optional[Answer] = None,
    echo: Optional[Echo] = None,
    start: Optional[dict[str, Any]] = None,
):
    """Runs `step` of `script` as the driver would: `start` on stdin, each request
    and release answered with `answer`, each `bytes` sent back through `echo`.
    Returns the exit code, the messages and stderr."""
    input = make_input(tmp_path, script.replace("MPY", repr(make_input(tmp_path, "")["mpy"])), extra)
    env = {**os.environ, "PYTHONPATH": str(SRC)}
    process = subprocess.Popen(
        [sys.executable, "-m", "henglosio.firmware"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
    )
    assert process.stdin and process.stdout and process.stderr

    def send(message: dict[str, Any]) -> None:
        assert process.stdin
        process.stdin.write((json.dumps(message) + "\n").encode())
        process.stdin.flush()

    send(start or {"type": "start", "protocol": 1, "step": step, "input": input})

    messages: list[dict[str, Any]] = []
    for line in process.stdout:
        message = json.loads(line)  # every stdout line is the channel's: anything else fails here
        messages.append(message)
        if message["type"] in ("request", "release"):
            reply = (answer or (lambda m: {"ok": True, "connection": {}}))(message) or {"ok": True}
            send({"id": message["id"], **reply})
        elif message["type"] == "bytes" and echo is not None:
            back = echo(base64.b64decode(message["data"]))
            if back:
                send({"type": "bytes", "id": message["id"], "data": base64.b64encode(back).decode()})
    process.stdin.close()
    stderr = process.stderr.read().decode()
    return process.wait(), messages, stderr


def logs(messages: list[dict[str, Any]]) -> str:
    return "".join(m["data"] for m in messages if m["type"] == "log")


def files(messages: list[dict[str, Any]]) -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    for m in messages:
        if m["type"] == "file":
            out[m["path"]] = out.get(m["path"], b"") + base64.b64decode(m["data"])
    return out


PREPARE = """
    def prepare(ctx):
        return {"mpy_cross": MPY}
"""


# ── prepare ──────────────────────────────────────────────────────────────────

def test_prepare_returns_mpy_cross_and_logs_what_it_runs(tmp_path: Path) -> None:
    code, messages, stderr = run(tmp_path, "prepare", """
        import sys
        def prepare(ctx):
            print("a print goes to stderr, never on the channel")
            ctx.run(sys.executable, ["-c", "print('from a tool:', 'ok')"])
            ctx.log(f"micropython {ctx.micropython}\\n")
            return {"mpy_cross": MPY}
    """)

    assert code == 0, stderr
    assert {"type": "phase", "phase": "prepare"} in messages
    assert "from a tool: ok" in logs(messages)
    assert "micropython 1.29.0" in logs(messages)
    assert "a print goes to stderr" in stderr
    assert messages[-1]["type"] == "result" and messages[-1]["value"]["mpy_cross"].endswith(("mpy-cross", "mpy-cross.cmd"))


def test_prepare_runs_once_until_forced(tmp_path: Path) -> None:
    script = """
        def prepare(ctx):
            ctx.log("PREPARING\\n")
            return {"mpy_cross": MPY}
    """
    run(tmp_path, "prepare", script)
    _, again, _ = run(tmp_path, "prepare", script)
    assert "PREPARING" not in logs(again)

    _, forced, _ = run(tmp_path, "prepare", script, {"force": True})
    assert "PREPARING" in logs(forced)


def test_prepare_without_mpy_cross_fails(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "prepare", """
        def prepare(ctx):
            return {"mpy_cross": "/nowhere/mpy-cross"}
    """)

    assert code == 1
    assert messages[-1]["type"] == "error" and messages[-1]["id"] == "bad_result"


def test_a_script_outside_the_board_is_refused(tmp_path: Path) -> None:
    input = make_input(tmp_path, PREPARE)
    input["board"]["script"] = "../evil.py"
    code, messages, _ = run(tmp_path, "prepare", PREPARE, start={"type": "start", "protocol": 1, "step": "prepare", "input": input})

    assert code == 1
    assert messages[-1]["id"] == "bad_script"


def test_another_protocol_is_refused(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "prepare", PREPARE, start={"type": "start", "protocol": 99, "step": "prepare", "input": {}})

    assert code == 1
    assert messages[-1]["id"] == "bad_protocol"


# ── build ────────────────────────────────────────────────────────────────────

def test_build_without_a_firmware_sends_the_runtime_as_mpy(tmp_path: Path) -> None:
    code, messages, stderr = run(tmp_path, "build", PREPARE)

    assert code == 0, stderr
    out = files(messages)
    assert out["hio/core/loop.mpy"] == b"M\x06hio/core/loop.py"
    assert out["hio/__init__.mpy"] == b"M\x06hio/__init__.py"
    assert out["main.py"] == b"import hio\n"
    assert json.loads(out["build.json"])["micropython"] == "1.29.0"
    assert "firmware.json" not in out
    result = messages[-1]["value"]
    assert result["frozen"] is False and result["modules"] == 2  # hio/__init__, hio/core/loop


def test_build_with_a_firmware_freezes_the_runtime_and_caches_it(tmp_path: Path) -> None:
    script = PREPARE + """
    def build(ctx):
        ctx.log("BUILDING\\n")
        manifest = open(ctx.freeze_manifest).read()
        open(ctx.firmware_output, "wb").write(b"FW:" + manifest.encode())
    """
    code, messages, stderr = run(tmp_path, "build", script)

    assert code == 0, stderr
    out = files(messages)
    info = json.loads(out["firmware.json"])
    assert info["image"] == "firmware.bin" and info["micropython"] == "1.29.0"
    assert out["firmware.bin"].startswith(b"FW:") and b"boards/manifest.py" in out["firmware.bin"]
    assert not any(path.endswith(".mpy") for path in out)
    assert messages[-1]["value"] == {"build_id": info["buildId"], "frozen": True, "modules": 2}

    _, again, _ = run(tmp_path, "build", script)
    assert "BUILDING" not in logs(again)
    assert json.loads(files(again)["firmware.json"])["buildId"] == info["buildId"]


def test_a_big_file_goes_in_chunks(tmp_path: Path) -> None:
    script = PREPARE + """
    def build(ctx):
        open(ctx.firmware_output, "wb").write(bytes(range(256)) * 1024)
    """
    code, messages, stderr = run(tmp_path, "build", script)

    assert code == 0, stderr
    chunks = [m for m in messages if m["type"] == "file" and m["path"] == "firmware.bin"]
    assert len(chunks) > 1 and [m["more"] for m in chunks][-1] is False
    assert files(messages)["firmware.bin"] == bytes(range(256)) * 1024


def test_a_failing_command_fails_the_step(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "build", PREPARE + """
    import sys
    def build(ctx):
        ctx.run(sys.executable, ["-c", "import sys; sys.exit(3)"])
    """)

    assert code == 1
    assert messages[-1]["type"] == "error" and messages[-1]["id"] == "build_failed"
    assert "exited with code 3" in messages[-1]["message"]


# ── compile ──────────────────────────────────────────────────────────────────

def test_compile_returns_each_module_or_its_error(tmp_path: Path) -> None:
    code, messages, stderr = run(tmp_path, "compile", PREPARE, {"modules": [
        {"name": "components/led/on.py", "source": "print('on')\n"},
        {"name": "components/led/bad.py", "source": "SYNTAX ERROR\n"},
    ]})

    assert code == 0, stderr
    result = messages[-1]["value"]
    assert base64.b64decode(result["mpy"]["components/led/on.py"]) == b"M\x06components/led/on.py"
    assert "SyntaxError" in result["errors"]["components/led/bad.py"]
    assert len(result["mpy_cross"]) == 64


# ── flash ────────────────────────────────────────────────────────────────────

SERIAL_FLASH = PREPARE + """
    import socket
    from urllib.parse import urlsplit
    def flash(ctx):
        def write(conn):
            parts = urlsplit(conn.url)
            with socket.create_connection((parts.hostname, parts.port)) as sock:
                sock.sendall(b"hello board")
                ctx.log(f"board said {sock.recv(100).decode()} at {conn.baudrate} via {parts.scheme}://{parts.hostname}\\n")
        ctx.send("serial", write=write)
"""


def test_serial_flash_reaches_the_board_through_the_channel(tmp_path: Path) -> None:
    code, messages, stderr = run(tmp_path, "flash", SERIAL_FLASH, {"flash": {"method": "serial", "baudrate": 921600, "erase": False}},
        answer=lambda m: {"ok": True, "connection": {"baudrate": m["options"]["baudrate"]}} if m["type"] == "request" else None,
        echo=lambda data: data.upper())

    assert code == 0, stderr
    request = next(m for m in messages if m["type"] == "request")
    # `write` stays in the machine; the baudrate goes to the driver.
    assert request["method"] == "serial" and request["options"] == {"baudrate": 921600}
    assert "board said HELLO BOARD at 921600 via rfc2217://127.0.0.1" in logs(messages)
    sent = [m for m in messages if m["type"] == "bytes"]
    assert sent and all(m["id"] == request["id"] for m in sent)
    assert {"type": "release", "id": request["id"]} in messages


def test_a_write_that_fails_still_releases(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "flash", PREPARE + """
    def flash(ctx):
        def write(conn):
            raise RuntimeError("esptool lost the board")
        ctx.send("serial", write=write)
    """, {"flash": {"method": "serial"}},
        answer=lambda m: {"ok": True, "connection": {"baudrate": 460800}} if m["type"] == "request" else None)

    assert code == 1
    assert any(m["type"] == "release" for m in messages)
    assert "esptool lost the board" in messages[-1]["message"]


def test_uf2_streams_the_file_to_the_driver_before_releasing(tmp_path: Path) -> None:
    image = tmp_path / "firmware.uf2"
    image.write_bytes(b"UF2" * 50_000)
    code, messages, stderr = run(tmp_path, "flash", PREPARE + f"""
    def flash(ctx):
        ctx.send("uf2", file={str(image)!r})
        ctx.log("written")
    """, {"flash": {"method": "uf2"}},
        answer=lambda m: {"ok": True, "connection": {"volume": "E:\\\\"}} if m["type"] == "request" else None)

    assert code == 0, stderr
    request = next(m for m in messages if m["type"] == "request")
    assert request["method"] == "uf2" and request["options"] == {"name": "firmware.uf2", "size": 150_000}
    kinds = [m["type"] for m in messages if m.get("id") == request["id"]]
    assert kinds[0] == "request" and kinds[-1] == "release" and kinds.count("bytes") > 1
    data = b"".join(base64.b64decode(m["data"]) for m in messages if m["type"] == "bytes")
    assert data == b"UF2" * 50_000


def test_flash_with_a_build_not_in_the_cache_fails(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "flash", PREPARE + """
    def flash(ctx): ...
    """, {"flash": {"method": "serial", "firmware": "0123456789abcdef"}})

    assert code == 1
    assert messages[-1]["id"] == "firmware_missing"


def test_flash_gets_the_built_firmware(tmp_path: Path) -> None:
    script = PREPARE + """
    def build(ctx):
        open(ctx.firmware_output, "wb").write(b"FW")
    def flash(ctx):
        ctx.log(f"writing {open(ctx.firmware, 'rb').read()!r} erase={ctx.erase}\\n")
    """
    _, built, _ = run(tmp_path, "build", script)
    build_id = built[-1]["value"]["build_id"]

    code, messages, stderr = run(tmp_path, "flash", script, {"flash": {"method": "serial", "erase": True, "firmware": build_id}})
    assert code == 0, stderr
    assert "writing b'FW' erase=True" in logs(messages)


def test_the_drivers_refusal_fails_the_step_with_its_id(tmp_path: Path) -> None:
    code, messages, _ = run(tmp_path, "flash", PREPARE + """
    def flash(ctx):
        ctx.send("serial", write=lambda conn: None)
    """, {"flash": {"method": "serial"}},
        answer=lambda m: {"ok": False, "error": {"id": "device_unavailable", "message": "COM3 is gone"}} if m["type"] == "request" else None)

    assert code == 1
    assert messages[-1] == {"type": "error", "id": "device_unavailable", "message": "COM3 is gone"}
    # Nothing was set up: nothing to release.
    assert not any(m["type"] == "release" for m in messages)
