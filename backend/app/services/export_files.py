"""Publish a generation under its entity lock, keeping a rollback set until commit."""

import os
import shutil
from pathlib import Path


def _files(outputs: Path, entity: str):
    for suffix in (".stl", ".step", ".3mf", ".hash", "_parts.zip", "_insert.stl", "_insert.step"):
        yield outputs / f"{entity}{suffix}"
    yield from outputs.glob(f"{entity}_part*.stl")


def recover(outputs: Path, entity: str):
    pending = outputs / f".{entity}.pending"
    if not pending.is_dir():
        return
    # Idempotent even if recovery itself is interrupted. Restore the marker last.
    for path in _files(outputs, entity):
        if not (pending / path.name).exists():
            path.unlink(missing_ok=True)
    for old in sorted(pending.iterdir(), key=lambda p: p.suffix == ".hash"):
        temp = outputs / f".{old.name}.restore"
        shutil.copyfile(old, temp)
        temp.replace(outputs / old.name)
    restored = outputs / f".{entity}.restored"
    shutil.rmtree(restored, ignore_errors=True)
    pending.rename(restored)
    shutil.rmtree(restored, ignore_errors=True)


def publish(work: Path, entity: str, revision: str):
    outputs = work.parent
    marker = work / f"{entity}.hash"
    marker.write_text(revision)
    previous = work / "previous"
    previous.mkdir()
    for path in _files(outputs, entity):
        if path.is_file():
            try:
                os.link(path, previous / path.name)
            except OSError:
                shutil.copyfile(path, previous / path.name)
    pending = outputs / f".{entity}.pending"
    previous.rename(pending)
    try:
        (outputs / marker.name).unlink(missing_ok=True)
        for old in pending.iterdir():
            if not (work / old.name).exists():
                (outputs / old.name).unlink(missing_ok=True)
        for path in work.iterdir():
            if path != marker:
                path.replace(outputs / path.name)
        marker.replace(outputs / marker.name)
        pending.rename(previous)
    except OSError:
        recover(outputs, entity)
        raise
