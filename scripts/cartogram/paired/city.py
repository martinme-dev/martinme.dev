"""City tracts share three drawings, and every pair can animate directly."""
import itertools
import json

import numpy as np
import shapely as sh

from fit import Mesh, flow, encode, POP_STEP
from corrections import (adjust, clearance, crossings, distribute, influence,
                         refine, round_areas, separate, untangle)
from motion import candidates, certify
from planes import decode, percent_error, project
from verify import check_plane, incidence, integer_arcs, require

import build
import metro


def read_city(assets):
    """Verify all identifiers and regenerate the original land grid from the cache."""
    topo = json.loads((assets/"monterrey.topo.json").read_text())
    variables = json.loads((assets/"variables.json").read_text())
    source = json.loads((metro.WORK/"normal.json").read_text())
    records = topo["objects"]["tracts"]["geometries"]
    ids = [g["properties"]["id"] for g in records]
    survey, municipalities, state = metro.census()
    require(len(set(ids)) == len(ids) == 2185 and set(survey) == set(ids), "Census mismatch")
    require(len(municipalities) == 18 and variables["ids"] == ids, "City ID order changed")
    for field, value in metro.PRINTED.items():
        require(metro.count_of(state, field) == value, "State total mismatch")
    for original, g in zip(source["objects"]["19a"]["geometries"], records, strict=True):
        require(original["properties"]["CVEGEO"] == g["properties"]["id"] and
                original["arcs"] == g["arcs"] and original["type"] == g["type"], "New tract or topology")
    arcs = [build.densify(a, metro.DENSIFY_M) for a in source["arcs"]]
    grid, transform = build.quantize(arcs)
    require(grid == topo["arcs"] and transform == topo["transform"], "Land moved")
    info = {k: metro.targets_for(field, ids, survey) for k, field in metro.SHAPES.items()}
    require([info["people"][1][i] or 0 for i in ids] == variables["population"], "Different counts")
    require(sum(n or 0 for n in info["empty"][1].values()) == 237948, "Changed housing totals")
    areas = sh.area(check_plane(decode(topo), records))
    current, insights = metro.census_tables(survey, municipalities, ids, areas)
    require(current == variables, "Tract data out of date")
    prior = json.loads((assets/"metrics.json").read_text())
    require(insights == prior["insights"], "Census facts out of date")
    return topo, records, ids, info, insights


def narrowest(base, dest, pairs):
    """Estimate the clearance available for rounding the moving endpoint.

    A displacement at the destination contributes t times as much at time t.
    The 64 probes help fitting only. The exported file has a continuous check.
    """
    n = len(pairs)
    best, when = np.full(n, np.inf), np.zeros(n)
    foot, normal = np.zeros(n), np.zeros((n, 2))
    for i in range(1, 65):
        t = i/64
        fraction, v, height = clearance((1-t)*base+t*dest, pairs)
        better = height < t*best
        best[better], when[better] = height[better]/t, t
        foot[better] = fraction[better]
        require(height.min() > 0, "Tangency needs another fit")
        normal[better] = v[better]/height[better, None]
    return when, best, foot, normal


def link(land, people, homes, mesh, index, edges, target):
    """Preserve both routes to the homes view. The people grid stays fixed."""
    pairs = candidates(land, homes, edges, pad=.14)
    extra = candidates(people, homes, edges, pad=.14)
    if len(crossings(people, homes, extra)[0]):
        for _ in range(5):
            homes = untangle(people, homes, extra, .04, .2, 60)
            homes = untangle(land, homes, pairs, .04, .2, 60)
            if not (len(crossings(land, homes, pairs)[0]) or len(crossings(people, homes, extra)[0])):
                break
        homes = separate(homes, pairs, .026)
        homes = adjust(land, homes, pairs, mesh, index, target, .022, .12, extra=(people, extra))
    pairs = candidates(land, homes, edges, pad=.08)
    extra = candidates(people, homes, edges, pad=.08)
    locked = np.zeros(len(homes), dtype=bool)
    for _ in range(3):
        t, h, u, normal = narrowest(people, homes, extra)
        near = (h < .026*.98) & (t < .98)
        if not near.any():
            break
        ids = extra[near]
        locked[ids] = True
        weights = influence(u[near])
        change = normal[near]*(.026-h[near, None])
        distribute(homes, ids, weights, change, 1., np.ones(len(ids)))
    return adjust(land, homes, pairs, mesh, index, target, .022, .12,
                  extra=(people, extra), locked=locked)


def fit_city(field, topo, records, weights):
    land_arcs = decode(topo)
    points, index = np.unique(np.concatenate(land_arcs), axis=0, return_inverse=True)
    cuts = np.cumsum(list(map(len, land_arcs)))[:-1]
    start = np.delete(np.arange(len(index)-1), cuts-1)
    edges = np.column_stack((index[start], index[start+1]))
    land = (points-points.mean(axis=0))/15
    mesh = Mesh(land[index], cuts, records)
    shapes = {}
    for name in ("people", "empty"):
        target = weights[name]
        x = flow(field, land, mesh, index, target, scale=1.)
        x = refine(land, x, edges, mesh, index, target, cap=.18)
        if name == "empty":
            x = link(land, people, x, mesh, index, edges, target)
        pairs = candidates(land, x, edges, pad=.06)
        x = round_areas(x, POP_STEP, pairs, mesh, index, target)
        if name == "people":
            people = x
        # Keep both grids in the positive quadrant. Translation does not affect area.
        drawing = encode(x+4096, index, cuts, POP_STEP)
        shapes[name] = {"transform": drawing["transform"], "arcs": drawing["arcs"]}
    return {**topo, "shapes": shapes}


def check_city(base, records, ids, info, obj):
    """Verify what is on disk. Never check only a fit held in memory."""
    require({k: v for k, v in obj.items() if k != "shapes"} ==
            {k: v for k, v in base.items() if k != "shapes"}, "Changed land or census IDs")
    require(set(obj["shapes"]) == set(info) == {"people", "empty"}, "Incomplete map")
    drawings = {"land": decode(obj)}
    lengths = list(map(len, drawings["land"]))
    nodes, first, edges, copies = incidence(drawings["land"])
    require(not copies, "Duplicate city edge")
    check_plane(drawings["land"], records)
    report = {"tracts": len(ids), "points": len(first), "edges": len(edges), "shapes": {}}
    for name, shape in obj["shapes"].items():
        require(shape["transform"]["scale"] == [POP_STEP]*2, "Unexpected grid")
        integer_arcs(shape)
        arcs = drawings[name] = decode(shape)
        require(list(map(len, arcs)) == lengths, "Unpaired city borders")
        peers, _, _, copies = incidence(arcs)
        require(not copies and np.array_equal(peers, nodes), "Split or merged city junction")
        targets = np.array([info[name][0][i] for i in ids])
        areas = sh.area(check_plane(arcs, records))
        errors = percent_error(areas, targets)
        i = abs(errors).argmax()
        require(abs(errors[i]) < .1, "City area error over the fit limit")
        report["shapes"][name] = {"worst_tract": ids[i], "error_pct": float(errors[i])}

    # The browser allows a direct change between any two of the three views.
    # Check the exact double coordinates and two independent Float32 layouts.
    for key, extent in (("decoded", None), ("screen_324", (324, 324)), ("screen_1014", (1014, 730))):
        planes = {}
        for name, arcs in drawings.items():
            points = np.concatenate(arcs) if extent is None else project(arcs, *extent)
            if extent is not None:
                check_plane(np.split(points, np.cumsum(lengths)[:-1]), records)
            planes[name] = points[first]
        report[key] = {a+"_"+b: certify(planes[a], planes[b], edges, doubles=True)
                       for a, b in itertools.combinations(drawings, 2)}
    return report
