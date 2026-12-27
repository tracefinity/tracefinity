"""Tests that sync_placed_tools carries a library rename into its placements.

Regression: the sync copied the tool name only when the outline, finger holes
or interior rings had changed. Once a placement was in sync, renaming the tool
left the old name in every bin.
"""
import json

import pytest
from fastapi.testclient import TestClient

from app.api import routes
from app.config import ensure_user_dirs
from app.main import app
from app.models.schemas import BinConfig, BinModel, FingerHole, PlacedTool, Point, Tool
from app.services.bin_service import sync_placed_tools


class _Store:
    def __init__(self, items):
        self._d = {item.id: item for item in items}

    def get(self, key):
        return self._d.get(key)


def _library_tool():
    return Tool(
        id="tool1",
        name="hammer",
        points=[Point(x=-20, y=-10), Point(x=20, y=-10), Point(x=20, y=10), Point(x=-20, y=10)],
        finger_holes=[FingerHole(id="h1", x=12, y=0, radius=4.0)],
        interior_rings=[[Point(x=-12, y=-4), Point(x=-4, y=-4), Point(x=-4, y=4), Point(x=-12, y=4)]],
    )


def _bin():
    # the library tool moved by (40, 30), with depths set on this placement only
    placed = PlacedTool(
        id="placement1",
        tool_id="tool1",
        name="hammer",
        points=[Point(x=20, y=20), Point(x=60, y=20), Point(x=60, y=40), Point(x=20, y=40)],
        finger_holes=[FingerHole(id="h1", x=52, y=30, radius=4.0, depth_override=12.0)],
        interior_rings=[[Point(x=28, y=26), Point(x=36, y=26), Point(x=36, y=34), Point(x=28, y=34)]],
        depth_override=25.0,
    )
    return BinModel(id="bin1", bin_config=BinConfig(), placed_tools=[placed])


def test_rename_reaches_placement_already_in_sync():
    tool = _library_tool()
    tools = _Store([tool])
    bin_data = _bin()
    # in sync before the rename, so no geometry change can carry the new name
    assert not sync_placed_tools(bin_data, tools)
    before = bin_data.placed_tools[0].model_dump(exclude={"name"})

    tool.name = "claw hammer"
    changed = sync_placed_tools(bin_data, tools)

    assert changed
    placed = bin_data.placed_tools[0]
    assert placed.name == "claw hammer"
    assert placed.model_dump(exclude={"name"}) == before


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(routes.settings, "storage_path", tmp_path)
    monkeypatch.setattr(routes, "_store_cache", {})
    monkeypatch.setattr(routes, "_project_store_cache", {})
    ensure_user_dirs(tmp_path / "default")
    _, tools, _ = routes.get_stores("default")
    tools.set("tool1", _library_tool())
    return TestClient(app)


def test_bin_load_saves_renamed_tool(client, tmp_path):
    bin_id = client.post("/api/bins", json={"tool_ids": ["tool1"]}).json()["id"]
    path = f"/api/bins/{bin_id}"
    assert client.get(path).json()["placed_tools"][0]["name"] == "hammer"

    assert client.put("/api/tools/tool1", json={"name": "claw hammer"}).status_code == 200

    assert client.get(path).json()["placed_tools"][0]["name"] == "claw hammer"
    saved = json.loads((tmp_path / "default" / "bins.json").read_text())
    assert saved[bin_id]["placed_tools"][0]["name"] == "claw hammer"
