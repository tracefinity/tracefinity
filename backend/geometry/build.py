"""Build the locked worker with the edge-index fix for cad-kernel's STEP writer."""

import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TARGET = ROOT / "target"


def build():
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--format-version", "1", "--locked"], cwd=ROOT,
    ))
    kernel = next(package for package in metadata["packages"] if package["name"] == "cad-kernel")
    source = Path(kernel["manifest_path"]).parent
    staging = TARGET / "patched-build"
    staging.mkdir(parents=True, exist_ok=True)

    # Cargo verifies the registry archive against Cargo.lock. Copy just this
    # dependency before applying the patch so other builds keep their sources.
    patched = staging / "cad-kernel"
    shutil.copytree(source, patched, dirs_exist_ok=True)
    patch = ROOT / f"cad-kernel-{kernel['version']}-step.patch"
    subprocess.run(["git", "apply", "--no-index", str(patch)], cwd=patched, check=True)

    manifest = (ROOT / "Cargo.toml").read_text()
    (staging / "Cargo.toml").write_text(manifest + '\n[patch.crates-io]\ncad-kernel = { path = "cad-kernel" }\n')
    shutil.copy2(ROOT / "Cargo.lock", staging / "Cargo.lock")
    shutil.copytree(ROOT / "src", staging / "src", dirs_exist_ok=True)
    subprocess.run(
        ["cargo", "build", "--offline", "--release", "--target-dir", str(TARGET)],
        cwd=staging, check=True,
    )


if __name__ == "__main__":
    build()
