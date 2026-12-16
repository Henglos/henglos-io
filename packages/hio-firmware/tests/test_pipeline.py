"""The runtime's staging and manifests — what a build freezes."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from henglosio.firmware.core.pipeline import StepFailed, stage_runtime, write_manifests


def platform(tmp_path: Path) -> dict:
    root = tmp_path / "platform"
    (root / "hio" / "core").mkdir(parents=True)
    (root / "hio" / "__init__.py").write_bytes(b"")
    (root / "hio" / "core" / "loop.py").write_bytes(b"def run(): pass\n")
    (root / "hio" / "core" / "__pycache__").mkdir()
    (root / "hio" / "core" / "__pycache__" / "loop.cpython-312.pyc").write_bytes(b"\0")
    (root / "henglosio" / "sdk").mkdir(parents=True)
    (root / "henglosio" / "sdk" / "pin.py").write_bytes(b"PIN = 1\n")
    return {"path": str(root), "packages": ["hio", "henglosio"], "files": []}


def test_stage_lays_out_the_packages_and_names_the_build(tmp_path: Path) -> None:
    stage = tmp_path / "stage"
    build_id = stage_runtime(platform(tmp_path), "identity", str(stage))

    assert (stage / "hio" / "core" / "loop.py").read_bytes() == b"def run(): pass\n"
    assert not (stage / "hio" / "core" / "__pycache__").exists()
    # A namespace on the host is a regular package on the board.
    assert (stage / "henglosio" / "__init__.py").read_bytes() == b""
    assert f'BUILD_ID = "{build_id}"' in (stage / "hio_build.py").read_text()


def test_the_build_id_follows_the_identity_and_the_sources(tmp_path: Path) -> None:
    data = platform(tmp_path)
    stage = str(tmp_path / "stage")
    first = stage_runtime(data, "identity", stage)

    assert stage_runtime(data, "identity", stage) == first
    assert stage_runtime(data, "another", stage) != first
    (Path(data["path"]) / "hio" / "core" / "loop.py").write_bytes(b"def run(): return 1\n")
    assert stage_runtime(data, "identity", stage) != first


def test_a_missing_package_fails(tmp_path: Path) -> None:
    data = platform(tmp_path)
    data["packages"].append("nowhere")
    with pytest.raises(StepFailed) as error:
        stage_runtime(data, "identity", str(tmp_path / "stage"))
    assert error.value.id == "bad_platform"


def test_manifests_freeze_the_ports_modules_and_the_runtime(tmp_path: Path) -> None:
    stage = tmp_path / "stage"
    data = platform(tmp_path)
    stage_runtime(data, "identity", str(stage))
    runtime, freeze = write_manifests(data, str(stage))

    text = Path(runtime).read_text()
    assert f'package("hio", base_path={json.dumps(str(stage))})' in text
    assert f'module("hio_build.py", base_path={json.dumps(str(stage))})' in text
    assert 'include("$(PORT_DIR)/boards/manifest.py")' in Path(freeze).read_text()
    assert f"include({json.dumps(runtime)})" in Path(freeze).read_text()
