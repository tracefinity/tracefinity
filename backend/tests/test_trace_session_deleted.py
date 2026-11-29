"""a session deleted while its trace is still running must stay deleted."""

from datetime import UTC, datetime
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

import app.api.routes as routes
from app.config import ensure_user_dirs
from app.main import app
from app.models.schemas import Point, Polygon, Session


def _traceable_session(tmp_path, monkeypatch):
    storage_path = tmp_path / "storage"
    user_path = storage_path / "default"
    ensure_user_dirs(user_path)
    routes._store_cache.clear()
    routes._project_store_cache.clear()
    monkeypatch.setattr(routes.settings, "storage_path", storage_path)
    monkeypatch.setattr(routes.settings, "tracers", "isnet")
    monkeypatch.setattr(routes.settings, "google_api_key", None)
    monkeypatch.setattr(routes.settings, "openrouter_api_key", None)

    sessions, _, _ = routes.get_stores("default")
    cv2.imwrite(str(user_path / "processed" / "corrected.png"), np.full((120, 120, 3), 255, dtype=np.uint8))
    sessions.set("session-1", Session(
        id="session-1",
        created_at=datetime.now(UTC).isoformat(),
        corrected_image_path="default/processed/corrected.png",
        scale_factor=1.0,
    ))
    return sessions, user_path / "processed" / "session-1_mask.png"


def _outline():
    return Polygon(
        id="polygon-1",
        points=[Point(x=10, y=10), Point(x=60, y=10), Point(x=60, y=60), Point(x=10, y=60)],
        label="tool 1",
        finger_holes=[],
        interior_rings=[],
    )


def _trace(client):
    return client.post("/api/sessions/session-1/trace", json={"provider": "google", "tracer": "isnet"})


def test_trace_leaves_a_session_deleted_during_the_model_call_deleted(tmp_path, monkeypatch):
    sessions, mask = _traceable_session(tmp_path, monkeypatch)

    class TracerDuringWhichTheSessionGoes:
        async def trace_tools(self, _image, _key, mask_output_path, before_mask_write=None, **_kwargs):
            sessions.delete("session-1")
            before_mask_write()
            Path(mask_output_path).write_bytes(b"mask")
            return [_outline()], mask_output_path

    monkeypatch.setattr(routes, "_get_tracer", lambda _tracer_id=None: TracerDuringWhichTheSessionGoes())

    resp = _trace(TestClient(app))

    assert resp.status_code == 404
    assert sessions.get("session-1") is None
    assert not mask.exists()


def test_trace_leaves_a_session_deleted_during_naming_deleted_and_removes_its_mask(tmp_path, monkeypatch):
    sessions, mask = _traceable_session(tmp_path, monkeypatch)

    class Tracer:
        async def trace_tools(self, _image, _key, mask_output_path, before_mask_write=None, **_kwargs):
            before_mask_write()
            Path(mask_output_path).write_bytes(b"mask")
            return [_outline()], mask_output_path

    async def naming_during_which_the_session_goes(_image_path, polygons):
        sessions.delete("session-1")
        return polygons

    monkeypatch.setattr(routes, "_get_tracer", lambda _tracer_id=None: Tracer())
    monkeypatch.setattr(routes, "name_polygons", naming_during_which_the_session_goes)

    resp = _trace(TestClient(app))

    assert resp.status_code == 404
    assert sessions.get("session-1") is None
    assert not mask.exists()


def test_trace_still_saves_outlines_for_a_session_that_is_kept(tmp_path, monkeypatch):
    sessions, mask = _traceable_session(tmp_path, monkeypatch)

    class Tracer:
        async def trace_tools(self, _image, _key, mask_output_path, before_mask_write=None, **_kwargs):
            before_mask_write()
            Path(mask_output_path).write_bytes(b"mask")
            return [_outline()], mask_output_path

    async def no_naming(_image_path, polygons):
        return polygons

    monkeypatch.setattr(routes, "_get_tracer", lambda _tracer_id=None: Tracer())
    monkeypatch.setattr(routes, "name_polygons", no_naming)

    resp = _trace(TestClient(app))

    assert resp.status_code == 200
    assert len(sessions.get("session-1").polygons) == 1
    assert mask.exists()
