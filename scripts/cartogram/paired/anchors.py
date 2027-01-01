"""Adjust only the terrain between and beyond the fixed urban tracts."""
import json
from pathlib import Path
import subprocess

import numpy as np
import shapely as sh

from corrections import cross
from planes import decode, polygons
from verify import require
import basemap


def twice_area(points, faces):
    p, q, r = (points[i] for i in faces.T)
    return cross(q-p, r-p)


def triangulate(points, images, anchors, positions):
    return basemap.Warp(np.vstack([points, anchors]),
                        {k: np.vstack([v, positions[k]]) for k, v in images.items()})


def square_diagonals(anchors, n):
    """A square has two valid Delaunay diagonals. Keep either choice usable."""
    lookup = {tuple(p): j+n for j, p in enumerate(anchors)}
    step = basemap.ANCHOR_M
    extra = []
    for (x, y), a in lookup.items():
        b = lookup.get((x+step, y))
        c = lookup.get((x+step, y+step))
        d = lookup.get((x, y+step))
        if None not in (b, c, d):
            extra.extend(((a, b, c), (c, d, a), (b, c, d), (d, a, b)))
    return np.asarray(extra, dtype=np.int64).reshape(-1, 3)


def relax(points, images, anchors, positions):
    """Push nearly inverted triangles apart. Never move a census boundary.

    For each triangle we want to gain area, take the shortest step along
    the gradient of signed area. Each free vertex averages its proposals.
    Only triangles with an adjustable corner can participate.
    """
    warp = triangulate(points, images, anchors, positions)
    n = len(points)
    faces = warp.triangles[(warp.triangles >= n).any(axis=1)]
    faces = np.vstack([faces, square_diagonals(anchors, n)])
    free = faces >= n
    before = twice_area(warp.land, faces)
    sign = np.sign(before)
    fitted = {}
    for name, image in images.items():
        scale, _ = basemap.similarity(points, image)
        target = np.abs(before)*scale**2*.035
        x = warp.images[name]
        for _ in range(180):
            short = target - twice_area(x, faces)*sign
            active = short > 1e-4
            if not active.any():
                break
            ids = faces[active]
            p = x[ids]
            g = (np.roll(p, -1, axis=1)-np.roll(p, 1, axis=1))[:, :, ::-1]*[1, -1]
            g *= (sign[active, None]*free[active])[:, :, None]
            factor = short[active]/np.maximum(1e-12, np.sum(g*g, axis=(1, 2)))
            proposal = (g*factor[:, None, None])[free[active]]
            key, k, count = np.unique(ids[free[active]], return_inverse=True, return_counts=True)
            delta = np.column_stack([np.bincount(k, z) for z in proposal.T])
            x[key] += .95*delta/count[:, None]
        # Judge the exact positions read from basemap.json, including rounding.
        step = basemap.SCALES[name]
        fitted[name] = np.rint(x[n:]/step)*step
    return fitted


def adjust_anchors(points, images, anchors, positions, tracts):
    """Start at the harmonic extension. Add anchors only in visible folds."""
    solid = sh.union_all(tracts)
    for _ in range(8):
        fitted = relax(points, images, anchors, positions)
        warp = triangulate(points, images, anchors, fitted)
        centers = warp.centroids()
        visible = ~sh.contains_xy(solid, *centers.T)
        sign = np.sign(twice_area(warp.land, warp.triangles))
        loss = np.maximum.reduce([-sign*twice_area(x, warp.triangles) for x in warp.images.values()])
        # Bound both the number of passes and the number of new points.
        # Subdivide folds of at least half a square drawing unit.
        choose = np.flatnonzero(visible & (loss >= 1))
        if not len(choose):
            return anchors, fitted
        if len(choose) > 220:
            choose = choose[np.argsort(loss[choose])[-220:]]
        extra = np.rint(centers[choose])
        ok = ~sh.contains_xy(solid, *extra.T)
        extra, choose = extra[ok], choose[ok]
        first = np.unique(np.vstack([warp.land, extra]), axis=0, return_index=True)[1]
        take = np.sort(first[first >= len(warp.land)])-len(warp.land)
        if not len(take):
            return anchors, fitted
        anchors = np.vstack([anchors, extra[take]])
        new = warp.triangles[choose[take]]
        positions = {s: np.vstack([fitted[s], x[new].mean(axis=1)]) for s, x in warp.images.items()}
    return anchors, relax(points, images, anchors, positions)


def renderer_folds(directory):
    """GEOS and D3 can choose different diagonals. Check both triangulations."""
    topo = json.loads((directory/"monterrey.topo.json").read_text())
    layers = json.loads((directory/"basemap.json").read_text())
    script = Path(__file__).with_name("terrain.mjs")
    output = subprocess.check_output(["node", str(script), str(directory)])
    tri = np.frombuffer(output, dtype=np.uint32).reshape(-1, 3)
    tracts = list(polygons(decode(topo), topo["objects"]["tracts"]["geometries"]))

    def all_points(name, obj):
        extra = np.asarray(layers["anchors"][name]).reshape(-1, 2)*layers["scales"][name]
        return np.vstack([np.concatenate(decode(obj)), extra])

    land = all_points("land", topo)
    require(len(tri) > 0 and tri.max() < len(land), "Unexpected terrain index")
    visible = ~sh.contains_xy(sh.union_all(tracts), *land[tri].mean(axis=1).T)
    before = twice_area(land, tri)
    report = {}
    for name, obj in topo["shapes"].items():
        after = twice_area(all_points(name, obj), tri)
        flipped = np.sign(before) != np.sign(after)
        ratio = 100*abs(after[visible & flipped]).sum()/abs(after).sum()
        require(ratio <= basemap.GATES["visible_folded_frame_pct"], "D3 terrain folds exceed limit")
        report[name] = {"triangles": int(flipped.sum()), "of": len(tri),
                        "visible_frame_pct": round(float(ratio), 7)}
    return report
