"""Area and its derivative on ordered rings with shared arc endpoints."""
import numpy as np


class Mesh:
    """One entry per occurrence of a vertex in a polygon ring."""

    def __init__(self, land, stops, geoms):
        self.stops, self.geoms = stops, geoms
        starts, ends = np.r_[0, stops], np.r_[stops, len(land)]
        vertices, regions, previous, following = [], [], [], []
        for j, g in enumerate(geoms):
            rings = g["arcs"] if g["type"] == "Polygon" else sum(g["arcs"], [])
            for ring in rings:
                ids = []
                for a in ring:
                    k = ~a if a < 0 else a
                    part = np.arange(starts[k], ends[k])
                    ids.extend((part[::-1] if a < 0 else part)[:-1])
                if len(ids) < 3:
                    raise ValueError("An input ring collapsed")
                vertices.extend(ids)
                regions.extend([j]*len(ids))
                previous.extend(ids[-1:] + ids[:-1])
                following.extend(ids[1:] + ids[:1])
        self.vertex, self.region = np.asarray(vertices), np.asarray(regions)
        self.prev, self.next = np.asarray(previous), np.asarray(following)
        self.reference = np.sign(self.signed_area(land))

    def signed_area(self, x):
        dy = x[self.next, 1] - x[self.prev, 1]
        return .5*np.bincount(self.region, x[self.vertex, 0]*dy, minlength=len(self.geoms))

    def signed_gradient(self, x, orientation):
        return (x[self.next]-x[self.prev])[:, ::-1]*[.5, -.5]*orientation[self.region, None]


def solve(target, rows, cols, gradient, size, damping):
    """Damped least squares on the area Jacobian. Keep only nonzero entries."""
    key, group = np.unique(rows*size + cols, return_inverse=True)
    i, j = key//size, key % size
    used, j = np.unique(j, return_inverse=True)
    g = np.array([np.bincount(group, d) for d in gradient.T])
    norm = np.sqrt(np.bincount(i, (g*g).sum(axis=0), minlength=len(target)))
    norm = np.maximum(norm, .0001)
    jac = g/norm[i]

    def transpose(q):
        return np.array([np.bincount(j, q[i]*d, minlength=len(used)) for d in jac])

    def apply(q):
        return np.bincount(i, (jac*transpose(q)[:, j]).sum(axis=0), minlength=len(target)) + damping*q

    residual = target/norm
    solution = np.zeros(len(target))
    direction = residual.copy()
    r2 = residual @ residual
    for _ in range(48):
        product = apply(direction)
        step = r2/max(product @ direction, 1e-20)
        solution += step*direction
        residual -= step*product
        new = residual @ residual
        if new < 1e-15:
            break
        direction = residual + new/r2*direction
        r2 = new
    return used, transpose(solution).T
