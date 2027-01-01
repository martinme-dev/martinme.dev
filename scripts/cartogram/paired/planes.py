"""Decode and measure the exported coordinates, independently of the fit."""
import numpy as np
import shapely


def decode(obj):
    trans = obj["transform"]
    return [np.cumsum(a, axis=0)*trans["scale"] + trans["translate"] for a in obj["arcs"]]


def polygons(arcs, geoms):
    def stitch(ring):
        parts = [arcs[i] if i >= 0 else arcs[~i][::-1] for i in ring]
        for i, part in enumerate(parts):
            if not np.array_equal(part[0], parts[i-1][-1]):
                raise ValueError("Open ring at arc " + str(ring[i]))
        return np.concatenate([a[:-1] for a in parts] + [parts[0][:1]])

    for g in geoms:
        parts = g["arcs"] if g["type"] == "MultiPolygon" else [g["arcs"]]
        yield shapely.geometry.shape({"type": "MultiPolygon",
                                      "coordinates": [[stitch(ring) for ring in p] for p in parts]})


def percent_error(areas, weights):
    return 100*((areas/areas.sum())/(weights/weights.sum()) - 1)


def project(arcs, width, height=None):
    """Match the page's two endpoint fits at one canvas width, before zoom."""
    if height is None:
        height = round(width*(.85 if width < 600 else .64))
    extent = np.array([width, height])
    xy = np.concatenate(arcs)*[1, -1]
    span = np.ptp(xy, axis=0)
    k = min((extent-16)/span)
    screen = extent*.5 + (xy - xy.min(axis=0) - span*.5)*k
    return screen.astype(np.float32).astype(float)
