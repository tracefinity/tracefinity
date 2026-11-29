import io
import json
import logging

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

import app.api.routes as routes
from app.config import ensure_user_dirs, settings
from app.main import app
from app.models.schemas import CaptureCrop, PhotoStation, Point, Session
from app.services.photo_station_store import PhotoStationStore


def _api_client(tmp_path, monkeypatch, photo_stations: bool = True):
    monkeypatch.setattr(settings, "storage_path", tmp_path)
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    monkeypatch.setattr(settings, "photo_stations", photo_stations)
    routes._store_cache.clear()
    routes._project_store_cache.clear()
    routes._photo_station_store_cache.clear()
    ensure_user_dirs(tmp_path / "default")
    return TestClient(app)


def _corners(width: float = 100.0, height: float | None = None):
    height = width if height is None else height
    return [
        Point(x=0, y=0),
        Point(x=width, y=0),
        Point(x=width, y=height),
        Point(x=0, y=height),
    ]


def _write_image(path, size=(120, 160)):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color=(32, 64, 96)).save(path)


def _image_bytes(size=(120, 160), fmt="PNG"):
    buf = io.BytesIO()
    Image.new("RGB", size, color=(32, 64, 96)).save(buf, format=fmt)
    return buf.getvalue()


STATION_CORNERS = [(10, 10), (90, 10), (90, 90), (10, 90)]
# the same 80 px sheet, 8 px across and down: 11.31 px, 8% of the 100 x 100 frame's diagonal
MOVED_SHEET = [(18, 18), (98, 18), (98, 98), (18, 98)]
# 3% smaller about its centre: each corner moves 1.70 px, 1.2% of the diagonal
SHRUNK_SHEET = [(11.2, 11.2), (88.8, 11.2), (88.8, 88.8), (11.2, 88.8)]
# corners dragged 5.66 px in from where detection puts the sheet, 4% of the diagonal
HAND_CORRECTED = [(14, 14), (86, 14), (86, 86), (14, 86)]


def _points(pairs):
    return [Point(x=x, y=y) for x, y in pairs]


def _pairs(points):
    return [(p.x, p.y) for p in points]


def _square_station(station_id="station-1", corners=STATION_CORNERS, **overrides):
    values = dict(
        id=station_id,
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_points(corners),
    )
    values.update(overrides)
    return PhotoStation(**values)


def _upload_with_station(client, station_id="station-1", size=(100, 100), **data):
    return client.post(
        "/api/upload",
        data={"station_id": station_id, **data},
        files={"image": ("photo.png", _image_bytes(size=size), "image/png")},
    )


def test_photo_station_feature_flag_defaults_off(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch, photo_stations=False)

    assert client.get("/api/api-keys").json()["photo_stations"] is False
    assert client.get("/api/photo-stations").status_code == 404

    resp = client.post(
        "/api/upload",
        data={"capture_crop": json.dumps({"x": 0, "y": 0, "width": 1, "height": 1})},
        files={"image": ("photo.png", _image_bytes(), "image/png")},
    )

    assert resp.status_code == 404


def test_photo_station_geometry_rejects_non_finite_values():
    with pytest.raises(ValidationError):
        Point(x=float("nan"), y=0)

    with pytest.raises(ValidationError):
        CaptureCrop(x=0, y=0, width=float("inf"), height=1)


def test_photo_station_store_round_trips(tmp_path):
    store = PhotoStationStore(tmp_path)
    station = PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    )

    store.set(station.id, station)
    reloaded = PhotoStationStore(tmp_path)

    assert reloaded.get("station-1").name == "Desk station"
    assert reloaded.get("station-1").corners[2].x == 100


def test_photo_station_store_logs_corrupt_json(tmp_path, caplog):
    store_path = tmp_path / "photo-stations.json"
    store_path.write_text("{invalid json!!!")

    with caplog.at_level(logging.ERROR):
        store = PhotoStationStore(tmp_path)

    assert store.all() == {}
    assert not store_path.exists()
    moved = list(tmp_path.glob("photo-stations.corrupt-*.json"))
    assert len(moved) == 1
    assert moved[0].read_text() == "{invalid json!!!"
    assert any("Failed to load" in record.message for record in caplog.records)


def test_create_station_from_confirmed_session(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="letter",
    ))

    resp = client.post("/api/photo-stations", json={
        "name": "Phone mount",
        "session_id": "session-1",
    })

    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "Phone mount"
    assert data["paper_size"] == "letter"
    assert data["image_width"] == 120


def test_create_station_copies_upload_to_station_owned_photo(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    original = tmp_path / "default" / "uploads" / "session-1.jpg"
    _write_image(original)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="letter",
    ))

    resp = client.post("/api/photo-stations", json={
        "name": "Phone mount",
        "session_id": "session-1",
    })

    assert resp.status_code == 200
    image_path = resp.json()["image_path"]
    assert image_path.startswith("default/station-photos/")
    assert "\\" not in image_path
    assert (tmp_path / image_path).exists()


def test_create_station_requires_confirmed_corners(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_width=120,
        original_image_height=160,
    ))

    resp = client.post("/api/photo-stations", json={
        "name": "Phone mount",
        "session_id": "session-1",
    })

    assert resp.status_code == 400


def test_create_station_rejects_wrong_corner_count(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_width=120,
        original_image_height=160,
        paper_size="a4",
    ))

    resp = client.post("/api/photo-stations", json={
        "name": "Phone mount",
        "session_id": "session-1",
        "paper_size": "a4",
        "corners": [{"x": 0, "y": 0}, {"x": 1, "y": 0}, {"x": 1, "y": 1}],
    })

    assert resp.status_code == 400


def test_get_photo_station_returns_single_station(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    ok = client.get("/api/photo-stations/station-1")
    missing = client.get("/api/photo-stations/missing")

    assert ok.status_code == 200
    assert ok.json()["name"] == "Desk station"
    assert missing.status_code == 404


def test_list_photo_stations_returns_recent_first(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("old", PhotoStation(
        id="old",
        name="Old station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
        created_at="2026-01-01T00:00:00+00:00",
        updated_at="2026-01-02T00:00:00+00:00",
    ))
    station_store.set("new", PhotoStation(
        id="new",
        name="New station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
        created_at="2026-01-03T00:00:00+00:00",
        updated_at="2026-01-04T00:00:00+00:00",
    ))

    resp = client.get("/api/photo-stations")

    assert resp.status_code == 200
    assert [station["id"] for station in resp.json()["stations"]] == ["new", "old"]


def test_update_station_renames_and_edits_corners(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.patch("/api/photo-stations/station-1", json={
        "name": "Phone station",
        "paper_size": "letter",
        "corners": [
            {"x": 5, "y": 6},
            {"x": 90, "y": 7},
            {"x": 88, "y": 92},
            {"x": 4, "y": 91},
        ],
    })

    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "Phone station"
    assert data["paper_size"] == "letter"
    assert data["corners"][0] == {"x": 5.0, "y": 6.0}
    assert station_store.get("station-1").corners[2].x == 88


def test_update_station_rejects_wrong_corner_count(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.patch("/api/photo-stations/station-1", json={
        "corners": [{"x": 5, "y": 6}, {"x": 90, "y": 7}, {"x": 88, "y": 92}],
    })

    assert resp.status_code == 400


def test_delete_station_removes_owned_photo(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    photo = tmp_path / "default" / "station-photos" / "station-1.jpg"
    _write_image(photo)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        image_path="default/station-photos/station-1.jpg",
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.delete("/api/photo-stations/station-1")

    assert resp.status_code == 200
    assert station_store.get("station-1") is None
    assert not photo.exists()


def test_station_suggestions_are_backend_owned_and_filter_far(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=101,
        original_image_height=122,
        corners=_corners(101, 122),
    ))
    station_store.set("near", PhotoStation(
        id="near",
        name="Near station",
        image_width=100,
        image_height=120,
        paper_size="a4",
        corners=_corners(100, 120),
    ))
    station_store.set("far", PhotoStation(
        id="far",
        name="Far station",
        image_width=160,
        image_height=120,
        paper_size="a4",
        corners=_corners(160, 120),
    ))

    resp = client.get("/api/sessions/session-1/station-suggestions")

    assert resp.status_code == 200
    data = resp.json()
    assert data["station_count"] == 2
    assert [s["station"]["id"] for s in data["suggestions"]] == ["near"]
    assert data["suggestions"][0]["match_status"] == "near"
    assert data["suggestions"][0]["height_delta_percent"] == pytest.approx(1.667)


def test_station_suggestions_return_empty_for_legacy_sessions_without_dimensions(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        corners=_corners(),
    ))
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.get("/api/sessions/session-1/station-suggestions")

    assert resp.status_code == 200
    assert resp.json() == {"suggestions": [], "station_count": 1}


def test_station_suggestions_compare_with_the_detected_sheet_once_a_station_is_applied(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    station_store.set("applied", _square_station("applied"))
    station_store.set("fits", _square_station("fits", corners=MOVED_SHEET))
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=100,
        original_image_height=100,
        corners=_points(STATION_CORNERS),
        detected_corners=_points(MOVED_SHEET),
        station_id="applied",
    ))

    resp = client.get("/api/sessions/session-1/station-suggestions")

    assert resp.status_code == 200
    by_id = {s["station"]["id"]: s for s in resp.json()["suggestions"]}
    assert by_id["applied"]["warnings"] == ["Detected paper corners differ from this station."]
    assert by_id["fits"]["max_corner_drift_px"] == 0
    assert by_id["fits"]["warnings"] == []


def test_upload_with_station_reuses_crop_and_corners(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Cropped station",
        image_width=100,
        image_height=100,
        capture_crop={"x": 0.25, "y": 0, "width": 0.5, "height": 1},
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.post(
        "/api/upload",
        data={"station_id": "station-1"},
        files={"image": ("photo.png", _image_bytes(size=(200, 100)), "image/png")},
    )

    assert resp.status_code == 200
    data = resp.json()
    assert data["corner_source"] == "station"
    assert data["station_id"] == "station-1"
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(data["session_id"])
    assert session.original_image_width == 100
    assert session.original_image_height == 100
    assert session.capture_crop.x == 0.25
    assert session.corners[2].x == 100
    assert station_store.get("station-1").last_used_at is not None
    assert station_store.get("station-1").updated_at is None


def test_upload_with_station_dimension_mismatch_does_not_orphan_upload(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    station_store = routes.get_photo_station_store("default")
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.post(
        "/api/upload",
        data={"station_id": "station-1"},
        files={"image": ("photo.png", _image_bytes(size=(140, 100)), "image/png")},
    )

    session_store, _, _ = routes.get_stores("default")
    assert resp.status_code == 400
    assert session_store.all() == {}
    assert list((tmp_path / "default" / "uploads").iterdir()) == []


def test_upload_with_station_warns_when_the_sheet_has_moved(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: MOVED_SHEET)

    resp = _upload_with_station(client)

    assert resp.status_code == 200
    data = resp.json()
    assert data["corner_source"] == "station"
    assert data["station_suggestion"]["max_corner_drift_px"] == pytest.approx(11.31, abs=0.01)
    assert data["station_suggestion"]["warnings"] == ["Detected paper corners differ from this station."]
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(data["session_id"])
    assert _pairs(session.corners) == STATION_CORNERS
    assert _pairs(session.detected_corners) == MOVED_SHEET
    assert session.station_id == "station-1"


def test_upload_with_station_warns_when_the_sheet_changes_size_without_moving_far(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: SHRUNK_SHEET)

    resp = _upload_with_station(client)

    assert resp.status_code == 200
    suggestion = resp.json()["station_suggestion"]
    assert suggestion["max_corner_drift_percent"] == pytest.approx(1.2, abs=0.01)
    assert suggestion["max_side_change_percent"] == pytest.approx(3.0, abs=0.01)
    assert suggestion["warnings"] == ["Detected paper size differs from this station. The camera may have moved."]


def test_upload_with_station_compares_with_the_sheet_the_station_was_saved_from(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station(
        corners=HAND_CORRECTED,
        detected_corners=_points(STATION_CORNERS),
    ))
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: STATION_CORNERS)

    resp = _upload_with_station(client)

    assert resp.status_code == 200
    data = resp.json()
    assert data["station_suggestion"]["max_corner_drift_px"] == 0
    assert data["station_suggestion"]["warnings"] == []
    session_store, _, _ = routes.get_stores("default")
    assert _pairs(session_store.get(data["session_id"]).corners) == HAND_CORRECTED


def test_upload_with_station_has_no_warnings_when_the_sheet_is_where_it_was(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())
    detected = [(10.4, 9.8), (90.2, 10.1), (89.7, 90.3), (10.1, 89.9)]
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: detected)

    resp = _upload_with_station(client)

    assert resp.status_code == 200
    suggestion = resp.json()["station_suggestion"]
    assert suggestion["match_status"] == "exact"
    assert suggestion["warnings"] == []


def test_upload_with_station_warns_when_no_sheet_is_found(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: None)

    resp = _upload_with_station(client)

    assert resp.status_code == 200
    data = resp.json()
    assert data["station_suggestion"]["warnings"] == [
        "No paper was detected in this upload. Reused corners must be checked manually."
    ]
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(data["session_id"])
    assert _pairs(session.corners) == STATION_CORNERS
    assert session.detected_corners is None
    assert session.station_id == "station-1"


def test_upload_with_station_leaves_no_file_when_detection_fails(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())

    def fail(*_args):
        raise RuntimeError("detector crashed")

    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", fail)

    with pytest.raises(RuntimeError, match="detector crashed"):
        _upload_with_station(client)

    session_store, _, _ = routes.get_stores("default")
    assert session_store.all() == {}
    assert list((tmp_path / "default" / "uploads").iterdir()) == []


def test_upload_without_station_keeps_the_detected_sheet_and_no_station(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: MOVED_SHEET)

    resp = client.post("/api/upload", files={"image": ("photo.png", _image_bytes(size=(100, 100)), "image/png")})

    assert resp.status_code == 200
    data = resp.json()
    assert data["station_suggestion"] is None
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(data["session_id"])
    assert _pairs(session.detected_corners) == MOVED_SHEET
    assert session.station_id is None


STATION_AREA = {"x": 0.25, "y": 0, "width": 0.5, "height": 1}


def test_upload_with_station_rejects_a_different_capture_area(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station(capture_crop=STATION_AREA))
    moved_area = {"x": 0.3, "y": 0, "width": 0.5, "height": 1}

    resp = _upload_with_station(client, size=(200, 100), capture_crop=json.dumps(moved_area))

    assert resp.status_code == 400
    assert resp.json()["detail"] == "capture area differs from the photo station's"
    session_store, _, _ = routes.get_stores("default")
    assert session_store.all() == {}
    assert list((tmp_path / "default" / "uploads").iterdir()) == []


def test_upload_with_station_accepts_the_station_area_sent_back(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station(capture_crop=STATION_AREA))
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: STATION_CORNERS)

    resp = _upload_with_station(client, size=(200, 100), capture_crop=json.dumps(STATION_AREA))

    assert resp.status_code == 200
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(resp.json()["session_id"])
    assert (session.original_image_width, session.original_image_height) == (100, 100)
    assert session.station_id == "station-1"


def test_upload_with_station_accepts_the_full_frame_when_the_station_has_no_area(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    routes.get_photo_station_store("default").set("station-1", _square_station())
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: STATION_CORNERS)
    full_frame = {"x": 0, "y": 0, "width": 1, "height": 1}

    resp = _upload_with_station(client, capture_crop=json.dumps(full_frame))

    assert resp.status_code == 200
    assert resp.json()["corner_source"] == "station"


def test_upload_with_capture_crop_detects_on_cropped_image(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)

    def detect(path):
        assert Image.open(path).size == (50, 80)
        return [(0, 0), (50, 0), (50, 80), (0, 80)]

    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", detect)

    resp = client.post(
        "/api/upload",
        data={"capture_crop": json.dumps({"x": 0, "y": 0, "width": 0.5, "height": 1})},
        files={"image": ("photo.png", _image_bytes(size=(100, 80)), "image/png")},
    )

    assert resp.status_code == 200
    data = resp.json()
    assert data["corner_source"] == "detected"
    session_store, _, _ = routes.get_stores("default")
    session = session_store.get(data["session_id"])
    assert session.original_image_width == 50
    assert session.original_image_height == 80
    assert session.capture_crop.width == 0.5


def test_upload_rejects_capture_crop_outside_image(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)

    resp = client.post(
        "/api/upload",
        data={"capture_crop": json.dumps({"x": 0.75, "y": 0, "width": 0.5, "height": 1})},
        files={"image": ("photo.png", _image_bytes(size=(100, 80)), "image/png")},
    )

    assert resp.status_code == 400


def test_reuse_station_scales_near_dimension_match(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=101,
        original_image_height=122,
        corners=_corners(101, 122),
    ))
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=120,
        paper_size="a4",
        corners=_corners(100, 120),
    ))

    resp = client.post("/api/sessions/session-1/reuse-corners", json={"station_id": "station-1"})

    assert resp.status_code == 200
    data = resp.json()
    assert data["paper_size"] == "a4"
    assert data["corners"][1]["x"] == 101
    assert data["corners"][2]["y"] == 122
    assert data["suggestion"]["match_status"] == "near"
    assert data["suggestion"]["warnings"]
    assert session_store.get("session-1").paper_size == "a4"
    assert station_store.get("station-1").updated_at is None


def test_reuse_station_measures_drift_from_the_detected_sheet_and_records_the_station(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    station_store.set("applied", _square_station("applied"))
    station_store.set("fits", _square_station("fits", corners=MOVED_SHEET))
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=100,
        original_image_height=100,
        corners=_points(STATION_CORNERS),
        detected_corners=_points(MOVED_SHEET),
        station_id="applied",
    ))

    resp = client.post("/api/sessions/session-1/reuse-corners", json={"station_id": "fits"})

    assert resp.status_code == 200
    assert resp.json()["suggestion"]["warnings"] == []
    session = session_store.get("session-1")
    assert _pairs(session.corners) == MOVED_SHEET
    assert _pairs(session.detected_corners) == MOVED_SHEET
    assert session.station_id == "fits"


def test_reuse_station_keeps_an_older_session_compared_with_what_was_detected(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    station_store.set("applied", _square_station("applied"))
    station_store.set("fits", _square_station("fits", corners=MOVED_SHEET))
    # uploaded before detection was kept apart: its corners are what was detected
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=100,
        original_image_height=100,
        corners=_points(MOVED_SHEET),
    ))

    reuse = client.post("/api/sessions/session-1/reuse-corners", json={"station_id": "applied"})
    suggestions = client.get("/api/sessions/session-1/station-suggestions")

    assert reuse.status_code == 200
    by_id = {s["station"]["id"]: s for s in suggestions.json()["suggestions"]}
    assert by_id["applied"]["warnings"] == ["Detected paper corners differ from this station."]
    assert by_id["fits"]["warnings"] == []


def test_reuse_station_requires_original_upload(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_width=100,
        original_image_height=100,
        corners=_corners(),
    ))
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.post("/api/sessions/session-1/reuse-corners", json={"station_id": "station-1"})

    assert resp.status_code == 404


def test_reuse_station_rejects_far_dimension_match(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    station_store = routes.get_photo_station_store("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.jpg",
        original_image_width=140,
        original_image_height=100,
        corners=_corners(140),
    ))
    station_store.set("station-1", PhotoStation(
        id="station-1",
        name="Desk station",
        image_width=100,
        image_height=100,
        paper_size="a4",
        corners=_corners(),
    ))

    resp = client.post("/api/sessions/session-1/reuse-corners", json={"station_id": "station-1"})

    assert resp.status_code == 400


def test_redetect_corners_updates_session_from_original_upload(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    original = tmp_path / "default" / "uploads" / "session-1.png"
    _write_image(original, size=(120, 160))
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="letter",
    ))
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: [(1, 2), (100, 3), (98, 120), (2, 118)])

    resp = client.post("/api/sessions/session-1/redetect-corners")

    assert resp.status_code == 200
    assert resp.json()["corners"][0] == {"x": 1.0, "y": 2.0}
    session = session_store.get("session-1")
    assert session.corners[2].x == 98
    assert session.paper_size == "letter"


def test_redetect_corners_detaches_the_station(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    _write_image(tmp_path / "default" / "uploads" / "session-1.png", size=(100, 100))
    session_store, _, _ = routes.get_stores("default")
    routes.get_photo_station_store("default").set("station-1", _square_station())
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=100,
        original_image_height=100,
        corners=_points(STATION_CORNERS),
        paper_size="a4",
        station_id="station-1",
    ))
    monkeypatch.setattr(routes.image_processor, "detect_paper_corners", lambda *_: MOVED_SHEET)

    resp = client.post("/api/sessions/session-1/redetect-corners")

    assert resp.status_code == 200
    session = session_store.get("session-1")
    assert _pairs(session.corners) == MOVED_SHEET
    assert _pairs(session.detected_corners) == MOVED_SHEET
    assert session.station_id is None


def test_delete_session_cleans_session_owned_files(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    paths = [
        tmp_path / "default" / "uploads" / "session-1.png",
        tmp_path / "default" / "processed" / "session-1_corrected.png",
        tmp_path / "default" / "processed" / "session-1_mask.png",
        tmp_path / "default" / "outputs" / "session-1.stl",
        tmp_path / "default" / "outputs" / "session-1.3mf",
    ]
    for path in paths:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"data")
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        corrected_image_path="default/processed/session-1_corrected.png",
        mask_image_path="default/processed/session-1_mask.png",
        stl_path="default/outputs/session-1.stl",
    ))

    resp = client.delete("/api/sessions/session-1")

    assert resp.status_code == 200
    assert session_store.get("session-1") is None
    assert all(not path.exists() for path in paths)


def test_set_corners_without_station_does_not_copy_station_photo(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    original = tmp_path / "default" / "uploads" / "session-1.png"
    corrected = tmp_path / "default" / "processed" / "session-1_corrected.png"
    _write_image(original)
    _write_image(corrected)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="a4",
    ))
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = client.post("/api/sessions/session-1/corners", json={
        "corners": [p.model_dump() for p in _corners()],
        "paper_size": "a4",
    })

    assert resp.status_code == 200
    assert resp.json()["station"] is None
    assert not (tmp_path / "default" / "station-photos").exists()


def test_set_corners_with_station_saves_station_photo(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    original = tmp_path / "default" / "uploads" / "session-1.png"
    corrected = tmp_path / "default" / "processed" / "session-1_corrected.png"
    _write_image(original)
    _write_image(corrected)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="a4",
    ))
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = client.post("/api/sessions/session-1/corners", json={
        "corners": [p.model_dump() for p in _corners()],
        "paper_size": "a4",
        "save_station_name": "Desk station",
    })

    assert resp.status_code == 200
    station = resp.json()["station"]
    assert station["name"] == "Desk station"
    assert station["image_path"].startswith("default/station-photos/")
    assert (tmp_path / station["image_path"]).exists()
    assert not original.exists()


def test_set_corners_station_copy_failure_keeps_original_upload(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    original = tmp_path / "default" / "uploads" / "session-1.png"
    corrected = tmp_path / "default" / "processed" / "session-1_corrected.png"
    _write_image(original)
    _write_image(corrected)
    session_store, _, _ = routes.get_stores("default")
    session_store.set("session-1", Session(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=120,
        original_image_height=160,
        corners=_corners(),
        paper_size="a4",
    ))
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    def fail_copy(*_args, **_kwargs):
        raise OSError("copy failed")

    monkeypatch.setattr(routes.shutil, "copy2", fail_copy)

    with pytest.raises(OSError, match="copy failed"):
        client.post("/api/sessions/session-1/corners", json={
            "corners": [p.model_dump() for p in _corners()],
            "paper_size": "a4",
            "save_station_name": "Desk station",
        })

    assert original.exists()


def _session_on_station(session_store, tmp_path, **overrides):
    original = tmp_path / "default" / "uploads" / "session-1.png"
    corrected = tmp_path / "default" / "processed" / "session-1_corrected.png"
    _write_image(original, size=(100, 100))
    _write_image(corrected, size=(100, 100))
    values = dict(
        id="session-1",
        original_image_path="default/uploads/session-1.png",
        original_image_width=100,
        original_image_height=100,
        corners=_points(STATION_CORNERS),
        paper_size="a4",
        station_id="station-1",
    )
    values.update(overrides)
    session_store.set("session-1", Session(**values))
    return corrected


def _confirm_corners(client, corners, paper_size="a4", **extra):
    return client.post("/api/sessions/session-1/corners", json={
        "corners": [{"x": x, "y": y} for x, y in corners],
        "paper_size": paper_size,
        **extra,
    })


def test_set_corners_keeps_the_station_when_its_corners_are_confirmed(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    routes.get_photo_station_store("default").set("station-1", _square_station())
    corrected = _session_on_station(session_store, tmp_path)
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = _confirm_corners(client, STATION_CORNERS)

    assert resp.status_code == 200
    assert session_store.get("session-1").station_id == "station-1"


def test_set_corners_detaches_the_station_when_a_corner_was_moved(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    routes.get_photo_station_store("default").set("station-1", _square_station())
    corrected = _session_on_station(session_store, tmp_path)
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = _confirm_corners(client, [(10, 10), (90, 10), (93, 90), (10, 90)])

    assert resp.status_code == 200
    assert session_store.get("session-1").station_id is None


def test_set_corners_detaches_the_station_when_the_paper_size_differs(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    routes.get_photo_station_store("default").set("station-1", _square_station())
    corrected = _session_on_station(session_store, tmp_path)
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = _confirm_corners(client, STATION_CORNERS, paper_size="letter")

    assert resp.status_code == 200
    assert session_store.get("session-1").station_id is None


def test_set_corners_attaches_the_station_it_saves(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    corrected = _session_on_station(session_store, tmp_path, station_id=None)
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = _confirm_corners(client, MOVED_SHEET, save_station_name="Bench")

    assert resp.status_code == 200
    assert session_store.get("session-1").station_id == resp.json()["station"]["id"]


def test_set_corners_saves_the_detected_sheet_with_the_station(tmp_path, monkeypatch):
    client = _api_client(tmp_path, monkeypatch)
    session_store, _, _ = routes.get_stores("default")
    corrected = _session_on_station(
        session_store,
        tmp_path,
        station_id=None,
        detected_corners=_points(STATION_CORNERS),
    )
    monkeypatch.setattr(routes.image_processor, "apply_perspective_correction", lambda *_: (str(corrected), 1.0))

    resp = _confirm_corners(client, HAND_CORRECTED, save_station_name="Bench")

    assert resp.status_code == 200
    station = routes.get_photo_station_store("default").get(resp.json()["station"]["id"])
    assert _pairs(station.corners) == HAND_CORRECTED
    assert _pairs(station.detected_corners) == STATION_CORNERS
