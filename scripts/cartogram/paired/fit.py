"""Fit the same set of moving borders to one set of area weights."""
import ctypes as c
from pathlib import Path
import subprocess
import sys

import numpy as np
import shapely as sh

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from mesh import Mesh
from planes import polygons
from motion import candidates
from corrections import clearance, separate
from verify import check_plane, require

LAND_STEP = 12  # metres in the original equal-area projection
UNIT = 600      # one drawing unit in metres at the initial map scale
POP_STEP = 1/64
FLOW_STEPS = 28


def simplify(raw, geoms):
    """Try 62 m per shared line. Restore every border of a failed region."""
    owners = []
    for record in geoms:
        rings = record["arcs"] if record["type"] == "Polygon" else sum(record["arcs"], [])
        owners.append([a if a >= 0 else ~a for ring in rings for a in ring])
    ids = np.repeat(np.arange(len(raw)), list(map(len, raw)))
    lines = sh.linestrings(np.concatenate(raw), indices=ids)
    simple = list(map(sh.get_coordinates, sh.simplify(lines, 62, preserve_topology=True)))
    before = sh.area(check_plane(raw, geoms))
    for _ in range(10):
        current = np.array(list(polygons(simple, geoms)))
        bad = ~sh.is_valid(current) | (abs(sh.area(current)/before-1) > .003)
        if not bad.any():
            bad = ~sh.is_empty(sh.coverage_invalid_edges(current))
        if not bad.any():
            return simple
        for i in np.flatnonzero(bad):
            for j in owners[i]:
                simple[j] = raw[j]
    raise ValueError("Simplification left a land defect")


def sample(line):
    """Long straight lines need interior points so they can bend together."""
    diff = np.diff(line, axis=0)
    n = np.maximum(np.ceil(np.linalg.norm(diff, axis=1)/3000).astype(int), 1)
    i = np.repeat(np.arange(len(n)), n)
    ends = np.r_[0, np.cumsum(n)]
    t = (np.arange(ends[-1])-ends[i])/n[i]
    return np.concatenate([line[i]+diff[i]*t[:, None], line[-1:]])


def prepare(raw, geoms):
    lines = list(map(sample, simplify(raw, geoms)))
    points, index = np.unique(np.concatenate(lines), axis=0, return_inverse=True)
    cuts = np.cumsum(list(map(len, lines)))[:-1]
    start = np.delete(np.arange(len(index)-1), cuts-1)
    edges = np.column_stack((index[start], index[start+1]))
    # A few distinct source junctions are separated by less than a millimetre.
    # Keep their identities through the 12 m integer grid.
    pairs = candidates(points, points, edges, pad=48.)
    near = pairs[clearance(points, pairs)[2] < 90]
    points = separate(points, near, 1.56*LAND_STEP)
    ref = np.rint(points/LAND_STEP)*LAND_STEP
    check_plane(np.split(ref[index], cuts), geoms)
    land = (ref-ref.mean(axis=0))/UNIT
    return ref, land, index, edges, Mesh(land[index], cuts, geoms)


def compile_field(folder):
    """Compile the adjacent source in a fresh, temporary folder."""
    library = Path(folder)/"field.so"
    link = "-dynamiclib" if sys.platform == "darwin" else "-shared"
    subprocess.run(["clang++", "-std=c++17", "-O3", "-Wall", "-Wextra", "-Werror",
                    "-ffp-contract=off", "-fno-math-errno", link, "-fPIC",
                    str(HERE/"field.cpp"), "-o", str(library)], check=True)
    field = c.CDLL(str(library)).field
    ints = np.ctypeslib.ndpointer(np.int32, ndim=1, flags="C_CONTIGUOUS")
    vec = np.ctypeslib.ndpointer(np.float64, ndim=1, flags="C_CONTIGUOUS")
    xy = np.ctypeslib.ndpointer(np.float64, ndim=2, flags="C_CONTIGUOUS")
    field.argtypes = [c.c_int, c.c_int, xy, xy, ints, ints, xy, vec, c.c_double,
                      c.c_int, c.c_double, vec, c.c_int, c.c_double]
    field.restype = c.c_int
    return field


def velocity(field, x, vertices, rows, gradients, targets, penalties, iteration):
    # One nonzero entry per vertex occurrence and per independent constraint.
    count = len(targets[0])
    require(0 < len(vertices) == len(rows) and vertices.min() >= 0 and
            vertices.max() < len(x), "Bad vertex index")
    require(0 <= rows.min() and rows.max() < count and np.all(rows[1:] >= rows[:-1]),
            "Constraints must be in row order")
    require(len(gradients) == len(targets) == len(penalties) and
            all(w.shape == (count,) for w in targets), "Bad constraint sizes")
    ids = np.ascontiguousarray(np.tile(vertices, len(targets)), dtype=np.int32)
    lengths = np.tile(np.bincount(rows, minlength=count), len(targets))
    offsets = np.r_[0, np.cumsum(lengths)].astype(np.int32)
    g = np.ascontiguousarray(np.vstack(gradients))
    rhs = np.concatenate(targets)
    damping = np.repeat(np.array(penalties, dtype=float), count)
    require(len(ids) == offsets[-1] == len(g) and len(offsets) == len(rhs)+1, "Broken sparse rows")
    require(x.shape == (len(x), 2) and g.shape == (len(ids), 2), "Expected x and y pairs")
    require(len(damping) == len(rhs) and np.all(damping > 0), "Missing damping term")
    require(ids.min() >= 0 and ids.max() < len(x) and len(ids) < 10_000_000, "Bad vertex index")
    require(np.max(abs(x)) < 100_000, "Point outside experiment bounds")
    require(np.isfinite(g).all() and np.isfinite(rhs).all(), "Nonfinite constraint")
    fine, levels, power, iterations = (8, 8, .55, 48) if iteration < 15 else (4, 9, .5, 55)
    out = np.empty_like(x)
    result = field(len(x), len(rhs), x, out, ids, offsets, g, rhs, fine, levels, power,
                   damping, iterations, (iteration*.382) % 1)
    require(result == 0 and np.isfinite(out).all(), "Invalid velocity")
    return out


def radius_squared(points, rows, weights):
    center = np.column_stack([np.bincount(rows, w) for w in (points*weights[:, None]).T])
    offset = points-center[rows]
    size = np.bincount(rows, weights*np.sum(offset*offset, axis=1))
    return size, 2*weights[:, None]*offset


def flow(field, land, mesh, index, pop, *, scale):
    """Area proportional to weight. During early steps also limit stretching.

    A rise of 1% in area asks for about 1% growth in squared radius. This
    secondary goal can yield to the area target where they are incompatible.
    The same scale applies to every area and cancels when computing shares.
    Varying the starting footprint changes how much of the frame it fills.
    """
    total = abs(mesh.signed_area(land[index])).sum()
    target = pop*total/pop.sum()*scale
    v = index[mesh.vertex]
    length = np.linalg.norm(land[index[mesh.next]] - land[index[mesh.prev]], axis=1)
    weights = length/np.bincount(mesh.region, length)[mesh.region]
    x = land.copy()
    for i in range(FLOW_STEPS):
        points = x[index]
        area = mesh.signed_area(points)*mesh.reference
        require(area.min() > 0, "A region changed orientation")
        error = np.log(target/area)
        gradients = [mesh.signed_gradient(points, mesh.reference)]
        changes = [area*error]
        penalties = [.035 if i < 15 else .008]
        if i < 17:
            size, derivative = radius_squared(x[v], mesh.region, weights)
            changes.append(size*error)
            gradients.append(derivative)
            penalties.append(.5)
        speed = velocity(field, x, v, mesh.region, gradients, changes, penalties, i)
        dt = min(.45, .35/max(abs(error).max(), 1e-12))
        x = x+dt*speed
    return x/np.sqrt(scale)


def encode(x, index, cuts, step):
    grid = np.rint(x[index]/step).astype(np.int64)
    origin = grid.min(axis=0)
    arcs = np.split(grid-origin, cuts)
    return {"arcs": [np.concatenate([a[:1], np.diff(a, axis=0)]).tolist() for a in arcs],
            "transform": {"scale": [step, step], "translate": (origin*step).tolist()}}
