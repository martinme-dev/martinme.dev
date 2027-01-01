"""Verify a saved national candidate without the numerical solver."""
import argparse
import json
from pathlib import Path
import sys

import numpy as np
import shapely as sh

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import planes as measure
from motion import certify


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_inputs(repo, normal):
    base = json.loads((repo / "src/assets/cartogram/mexico.topo.json").read_text())
    source = json.loads(normal.read_text())
    geoms = base["objects"]["municipios"]["geometries"]
    ids = [g["properties"]["id"] for g in geoms]
    pop = np.array([g["properties"]["population"] for g in geoms])
    require(len(ids) == len(set(ids)) == 2469 and pop.sum() == 126_014_024, "Unexpected census")
    require(np.issubdtype(pop.dtype, np.integer) and np.all(pop > 0), "Invalid counts")
    originals = source["objects"]["00mun"]["geometries"]
    for key, g, original in zip(ids, geoms, originals, strict=True):
        require(key == original["properties"]["CVEGEO"], "Land IDs out of order")
        require(g["properties"]["name"] == original["properties"]["NOMGEO"] and
                g["properties"]["state"] == original["properties"]["CVE_ENT"], "Relabelled municipality")
        require(g["arcs"] == original["arcs"] and g["type"] == original["type"], "Changed borders")
    raw = [np.asarray(a, dtype=float) for a in source["arcs"]]
    require(len(raw) == len(base["arcs"]), "Missing border")
    return base, geoms, raw, pop


def integer_arcs(obj):
    scale = obj["transform"]["scale"]
    require(scale[0] == scale[1] and 0 < scale[0] < np.inf, "Expected one positive scale")
    steps = np.concatenate(obj["arcs"])
    require(steps.ndim == 2 and steps.shape[1] == 2 and np.issubdtype(steps.dtype, np.integer),
            "Integer coordinates required")
    require(steps.max() < 2**31 and steps.min() > -2**31, "Coordinate out of range")
    return [np.cumsum(a, axis=0, dtype=np.int64) for a in obj["arcs"]]


def incidence(arcs):
    """Give the same number to endpoints joined in the source and nowhere else."""
    if min(map(len, arcs)) < 2:
        raise ValueError("Border without an edge")
    coords = np.concatenate(arcs)
    cuts = np.cumsum(list(map(len, arcs)))[:-1]
    ends = np.r_[0, cuts, cuts-1, len(coords)-1]
    _, first, ids, counts = np.unique(coords, axis=0, return_index=True, return_inverse=True,
                                      return_counts=True)
    require(np.all(np.delete(counts[ids], ends) == 1), "Unexpected shared interior point")
    # Renumber junctions in encounter order so a change of position is immaterial.
    _, order, which = np.unique(ids[ends], return_index=True, return_inverse=True)
    junctions = order[which]
    i = np.delete(np.arange(len(coords)-1), cuts-1)
    edges = np.column_stack((ids[i], ids[i+1]))
    # The original contains two pairs of two-point arcs written in opposite
    # directions. One of the four arcs is unreferenced. Preserve the same
    # pairs, and check the physical segment once. Never allow a new pair.
    _, key, multiplicity = np.unique(np.sort(edges, axis=1), axis=0,
                                     return_inverse=True, return_counts=True)
    arc_id = np.repeat(np.arange(len(arcs)), np.array(list(map(len, arcs)))-1)
    repeated = [tuple(arc_id[key == k]) for k in np.flatnonzero(multiplicity > 1)]
    return junctions, first, edges, sorted(repeated)


def check_plane(arcs, geoms):
    regions = np.array(list(measure.polygons(arcs, geoms)))
    require(np.all(sh.is_valid(regions)), "Invalid ring or polygon")
    require(sh.coverage_is_valid(regions), "Not an edge-matched coverage")
    require(np.all(sh.area(regions) > 0), "Collapsed area")
    return regions


def screen(arcs, width):
    xy = measure.project(arcs, width)
    # The model rounds endpoints once to Float32. These two layouts have
    # at least eight pixels of padding. Preserve every bit of each coordinate.
    scaled = xy * 2**20
    require(np.array_equal(np.rint(scaled), scaled), "Subpixel conversion lost precision")
    return scaled.astype(np.int64)


def verify(base, geoms, raw, pop, obj):
    require(base["objects"] == obj["objects"], "Changed census, topology or draw order")
    require(obj["transform"]["scale"] == [12, 12] and
            obj["cartogram"]["transform"]["scale"] == [1/64, 1/64], "Unexpected map grid")
    a, b = integer_arcs(obj), integer_arcs(obj["cartogram"])
    require(list(map(len, a)) == list(map(len, b)) and len(a) == len(raw), "Unpaired borders")
    junctions, first, edges, repeated = incidence(a)
    for arcs in (raw, b):
        peers, _, _, copies = incidence(arcs)
        require(copies == repeated, "Duplicated or dropped a border segment")
        require(np.array_equal(peers, junctions), "Split or merged junction")
    edges = np.unique(np.sort(edges, axis=1), axis=0)
    land, moving = measure.decode(obj), measure.decode(obj["cartogram"])
    source = check_plane(raw, geoms)
    start, end = check_plane(land, geoms), check_plane(moving, geoms)
    errors = measure.percent_error(sh.area(end), pop)
    drift = measure.percent_error(sh.area(start), sh.area(source))
    # Compare corresponding arcs, including every vertex, in projected metres.
    displacement = sh.hausdorff_distance([sh.LineString(x) for x in raw],
                                         [sh.LineString(x) for x in land])
    require(abs(errors).max() < .05, "Population area drift above the trial limit")
    require(abs(drift).max() < 1 and displacement.max() < 100, "Land drift above the trial limit")
    report = {
        "municipios": len(pop), "population": int(pop.sum()), "points": len(first),
        "edges": len(edges), "arcs": len(raw),
        "max_population_error_pct": float(abs(errors).max()),
        "max_land_share_change_vs_source_pct": float(abs(drift).max()),
        "max_discrete_hausdorff_m": float(displacement.max()),
        "repeated_source_arcs": [list(map(int, pair)) for pair in repeated],
        "grid": certify(np.concatenate(a)[first], np.concatenate(b)[first], edges),
    }
    # Separate fits, translations and a common reflection keep the same path up
    # to a change in time. Recheck the two rounded layouts on their own grids.
    cuts = np.cumsum(list(map(len, land)))[:-1]
    for width in (324, 1014):
        p, q = screen(land, width), screen(moving, width)
        check_plane(np.split(p, cuts), geoms)
        check_plane(np.split(q, cuts), geoms)
        report[f"screen_{width}"] = certify(p[first], q[first], edges)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--normal", type=Path,
                        default=Path.home()/".cache/martinme-cartogram/work/normal_100m.json")
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    result = verify(*read_inputs(args.repo, args.normal), json.loads(args.candidate.read_text()))
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
