"""Tests that sync_placed_tools keeps interior rings where they were placed.

Regression: library outlines are centred on their bounding box, so their vertex
mean is usually off the origin. The bin page rebuilt rings around the placed
outline's vertex mean without allowing for that, moving every hole on load and
saving the moved copy. GET /bins/{id} is now the only sync, so it has to place
rings correctly and repair bins saved with moved holes.
"""
import math

import pytest

from app.models.schemas import BinConfig, BinModel, PlacedTool, Point, Tool
from app.services.bin_service import sync_placed_tools


class _Store:
    def __init__(self, items):
        self._d = {item.id: item for item in items}

    def get(self, key):
        return self._d.get(key)


# bar with most of its vertices on the right end, like a toothed jaw; its
# vertex mean sits about 25 mm right of the bounding-box centre
LIBRARY_POINTS = [(-40.0, -10.0), *[(40.0, -10.0 + i * 2.5) for i in range(9)], (-40.0, 10.0)]
LIBRARY_HOLE = [(-33.0, -3.0), (-27.0, -3.0), (-27.0, 3.0), (-33.0, 3.0)]
OFFSET = (63.0, 42.0)


def _place(coords, rotation):
    rad = math.radians(rotation)
    cos_r, sin_r = math.cos(rad), math.sin(rad)
    return [
        (x * cos_r - y * sin_r + OFFSET[0], x * sin_r + y * cos_r + OFFSET[1])
        for x, y in coords
    ]


def _points(coords):
    return [Point(x=x, y=y) for x, y in coords]


def _coords(points):
    return [(p.x, p.y) for p in points]


def _library_tool():
    return Tool(
        id="tool1",
        name="wrench",
        points=_points(LIBRARY_POINTS),
        interior_rings=[_points(LIBRARY_HOLE)],
    )


def _bin(rotation, ring):
    placed = PlacedTool(
        id="placement1",
        tool_id="tool1",
        name="wrench",
        points=_points(_place(LIBRARY_POINTS, rotation)),
        interior_rings=[_points(ring)],
        rotation=rotation,
    )
    return BinModel(id="bin1", bin_config=BinConfig(), placed_tools=[placed])


def _flatten(coords):
    return [v for xy in coords for v in xy]


@pytest.mark.parametrize("rotation", [0.0, 105.92])
def test_rings_stay_where_they_were_placed(rotation):
    bin_data = _bin(rotation, _place(LIBRARY_HOLE, rotation))

    sync_placed_tools(bin_data, _Store([_library_tool()]))

    pt = bin_data.placed_tools[0]
    assert _flatten(_coords(pt.points)) == pytest.approx(_flatten(_place(LIBRARY_POINTS, rotation)), abs=1e-9)
    assert _flatten(_coords(pt.interior_rings[0])) == pytest.approx(_flatten(_place(LIBRARY_HOLE, rotation)), abs=1e-9)


@pytest.mark.parametrize("rotation", [0.0, 105.92])
def test_rings_saved_off_their_outline_are_restored(rotation):
    # what the bin page saved: the library ring around the placed vertex mean
    n = len(LIBRARY_POINTS)
    mean = (sum(x for x, _ in LIBRARY_POINTS) / n, sum(y for _, y in LIBRARY_POINTS) / n)
    rad = math.radians(rotation)
    drift = (mean[0] * math.cos(rad) - mean[1] * math.sin(rad), mean[0] * math.sin(rad) + mean[1] * math.cos(rad))
    moved = [(x + drift[0], y + drift[1]) for x, y in _place(LIBRARY_HOLE, rotation)]
    bin_data = _bin(rotation, moved)

    changed = sync_placed_tools(bin_data, _Store([_library_tool()]))

    assert changed
    ring = bin_data.placed_tools[0].interior_rings[0]
    assert _flatten(_coords(ring)) == pytest.approx(_flatten(_place(LIBRARY_HOLE, rotation)), abs=1e-9)
