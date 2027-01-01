"""Local corrections to paired borders. A failed fit is never a certificate.

Here all coordinates are floating point. The independent check in motion.py
uses the exported integer grids and rejects missed or ambiguous contacts.
"""
import numpy as np

from mesh import solve
from motion import candidates


def dot(a, b):
    return (a*b).sum(axis=-1)


def norm(x):
    return np.linalg.norm(x, axis=-1)


def cross(a, b):
    return a[:, 0]*b[:, 1] - a[:, 1]*b[:, 0]


def clearance(x, triples):
    """Vector from the closest point on each segment to its opposing vertex."""
    p, a, b = triples.T
    u, v = x[p]-x[a], x[b]-x[a]
    q = np.clip(dot(u, v)/np.maximum(dot(v, v), 1e-30), 0, 1)
    diff = u-q[:, None]*v
    return q, diff, norm(diff)


def distribute(x, triples, weights, displacement, strength=1., priority=None):
    # Each proposal moves the point and both edge endpoints in proportion to
    # their influence. Average competing proposals at the shared vertex.
    ids, group = np.unique(triples, return_inverse=True)
    size = np.sum(weights*weights, axis=1)
    change = (displacement/size[:, None])[:, None, :] * weights[:, :, None]
    vote = np.ones_like(weights)
    if priority is not None:
        vote = priority[:, None]*np.minimum(abs(weights)*3, 1)
        change *= vote[:, :, None]
    total = np.bincount(group.ravel(), vote.ravel())
    shift = np.array([np.bincount(group.ravel(), d) for d in change.reshape(-1, 2).T]).T
    x[ids] += strength*shift/np.maximum(1e-12, total[:, None])


def influence(q):
    return np.stack([np.ones(len(q)), q-1, -q], axis=1)


def separate(points, pairs, distance):
    """Open a little space before rounding. Keep each initial outward direction."""
    x = points.copy()
    _, v, h = clearance(x, pairs)
    if np.any(h == 0):
        raise ValueError("Coincident positions before rounding")
    near = h < 2*distance
    pairs, n = pairs[near], (v/h[:, None])[near]
    for _ in range(500):
        q, v, _ = clearance(x, pairs)
        gap = distance - dot(v, n)
        take = gap > 1e-8
        if not np.any(take):
            break
        distribute(x, pairs[take], influence(q[take]), n[take]*gap[take, None])
    return x


def crossings(land, x, triples):
    """Find contact times for correction. Set z=t/(1-t) and solve A+Bz+Cz²."""
    p, a, b = triples.T
    u, v = land[p]-land[a], land[b]-land[a]
    s, w = x[p]-x[a], x[b]-x[a]
    A, B, C = cross(u, v), cross(u, w)+cross(s, v), cross(s, w)
    disc = B*B - 4*A*C
    keep = (disc >= 0) & ((A*C <= 0) | (B*C < 0))
    root = -.5*(B[keep] + np.copysign(np.sqrt(disc[keep]), B[keep]))
    numer = np.column_stack([root, A[keep]])
    denom = np.column_stack([C[keep], root])
    i, j = np.nonzero((numer*denom >= 0) & (abs(numer)+abs(denom) > 0))
    t = numer[i, j]/(numer[i, j]+denom[i, j])
    ids = triples[keep][i]
    pos = (1-t[:, None, None])*land[ids] + t[:, None, None]*x[ids]
    on = dot(pos[:, 0]-pos[:, 1], pos[:, 0]-pos[:, 2]) < 1e-12
    return ids[on], t[on]


def untangle(land, x, triples, distance, cap, iterations):
    """Push a vertex back toward the side it occupied before contact."""
    for _ in range(iterations):
        ids, t = crossings(land, x, triples)
        if not len(ids):
            break
        pos = (1-t[:, None, None])*land[ids] + t[:, None, None]*x[ids]
        u, v = pos[:, 0]-pos[:, 1], pos[:, 2]-pos[:, 1]
        weights = influence(np.clip(dot(u, v)/np.maximum(dot(v, v), 1e-25), 0, 1))
        origin = np.sum(land[ids]*weights[:, :, None], axis=1)
        n = v[:, ::-1]*[-1, 1]/np.maximum(norm(v)[:, None], 1e-25)
        n *= np.where(dot(n, origin) > 0, 1, -1)[:, None]
        short = norm(v) < 1e-12
        n[short] = origin[short]/norm(origin[short])[:, None]
        gap = distance - np.sum(dot(x[ids], n[:, None, :])*weights, axis=1)
        active = gap > 0
        move = n[active]*np.minimum(gap[active], cap)[:, None]
        distribute(x, ids[active], weights[active], move, .8, (1.002-t[active])**1.2)
    return x

def adjust(land, x, pairs, mesh, inv, pop, gap, cap, *, extra=None, locked=None):
    """Fit areas by moving shared points into available space near the boundary."""
    vertex = inv[mesh.vertex]
    target = pop/pop.sum()
    if locked is None:
        locked = np.zeros(len(x), dtype=bool)

    def contacts(points):
        bad = crossings(land, points, pairs)[0]
        if extra is not None:
            base, near = extra
            bad = np.vstack([bad, crossings(base, points, near)[0]])
        return bad

    for _ in range(26):
        a = mesh.signed_area(x[inv])*mesh.reference
        delta = a.sum()*target-a
        if np.max(abs(delta)/(a.sum()*target)) < 1e-6:
            break
        room = np.full(len(x), cap)
        h = clearance(x, pairs)[2]
        np.minimum.at(room, pairs, np.maximum((h-gap)*.44, 0)[:, None])
        room[locked] = 0
        scale = np.sqrt(room)
        g = mesh.signed_gradient(x[inv], mesh.reference)*scale[vertex, None]
        ids, d = solve(delta, mesh.region, vertex, g, len(x), .003)
        d *= scale[ids, None]
        d *= np.minimum(.86, room[ids]/np.maximum(norm(d), 1e-20))[:, None]
        y = x.copy()
        y[ids] += d
        for _ in range(18):
            bad = contacts(y)
            if not len(bad):
                break
            locked[bad] = True
            y[bad] = x[bad]
        else:
            raise ValueError("Could not keep the local correction clear")
        x = y
    return x


def refine(land, x, edges, mesh, inv, pop, *, cap=.08):
    gap = .026
    for _ in range(6):
        pairs = candidates(land, x, edges, pad=.14)
        bad, _ = crossings(land, x, pairs)
        area = abs(mesh.signed_area(x[inv]))
        err = np.max(abs((area/area.sum())/(pop/pop.sum())-1))
        if not len(bad) and err < 2e-6 and clearance(x, pairs)[2].min() > .7*gap:
            return x
        x = untangle(land, x, pairs, gap, .35, 80)
        for _ in range(4):
            x = separate(x, pairs, gap)
            x = untangle(land, x, pairs, gap*1.2, .15, 50)
            if not len(crossings(land, x, pairs)[0]) and clearance(x, pairs)[2].min() > gap*.95:
                break
        if not len(crossings(land, x, pairs)[0]):
            x = adjust(land, x, pairs, mesh, inv, pop, gap*.92, cap)
    raise ValueError("Area or clearance stopped improving")


def round_areas(x, step, pairs, mesh, inv, pop):
    """Try grid steps that reduce the sum of squared relative area errors.

    Move each vertex at most one cell. A step transfers equal and opposite
    signed area across a shared boundary. Never move junctions here.
    """
    grid = np.rint(x/step).astype(np.int64)
    interior = np.ones(len(inv), bool)
    interior[np.r_[0, mesh.stops, mesh.stops-1, len(inv)-1]] = False
    v = np.flatnonzero(interior)
    room = np.full(len(grid), np.inf)
    np.minimum.at(room, pairs, clearance(grid, pairs)[2][:, None])
    v = v[room[inv[v]] >= 3]

    owner = np.full(len(inv), len(pop))
    other = np.full(len(inv), -1)
    np.minimum.at(owner, mesh.vertex, mesh.region)
    np.maximum.at(other, mesh.vertex, mesh.region)
    other = np.where(other == owner, len(pop), other)
    if not np.all(owner[v] < len(pop)):
        raise ValueError("Unowned interior point")
    # The last position of an arc in a ring can refer to its neighbor's start.
    # Identify direction via the actual shared node, not the storage offset.
    sign = np.zeros(len(inv))
    use = mesh.region == owner[mesh.vertex]
    forward = inv[mesh.prev[use]] == inv[mesh.vertex[use]-1]
    sign[mesh.vertex[use]] = mesh.reference[mesh.region[use]]*np.where(forward, 1, -1)
    directions = np.array([[1, 0], [0, 1], [1, 1], [1, -1]])
    for _ in range(18):
        area = 2*mesh.signed_area(grid[inv])*mesh.reference
        target = area.sum()*pop/pop.sum()
        err = target-area
        active = np.r_[abs(err) > .00001*target, False]
        v = v[active[owner[v]] | active[other[v]]]
        if not len(v):
            break
        a, b = owner[v], other[v]
        d = (grid[inv[v+1]]-grid[inv[v-1]])[:, ::-1]*[1, -1]
        transfer = (d @ directions.T)*sign[v, None]
        weight = np.r_[1/target**2, 0.]
        residual = np.r_[err, 0.]*weight
        gain = 2*(residual[a]-residual[b])[:, None]*transfer
        benefit = abs(gain)-(weight[a]+weight[b])[:, None]*transfer**2
        choice = benefit.argmax(axis=1)
        score = benefit[np.arange(len(v)), choice]
        best = np.full(len(pop)+1, -1.)
        np.maximum.at(best, a, score)
        np.maximum.at(best, b, score)
        best[-1] = -1
        good = (score > 0) & (score >= best[a]) & (score >= best[b])
        # One move per affected region. Break ties in border order.
        first = np.full(len(pop)+1, len(inv))
        np.minimum.at(first, a[good], v[good])
        np.minimum.at(first, b[good], v[good])
        first[-1] = len(inv)
        take = np.flatnonzero(good & (v <= first[a]) & (v <= first[b]))
        if not len(take):
            break
        move = directions[choice[take]]*np.sign(gain[take, choice[take]]).astype(int)[:, None]
        grid[inv[v[take]]] += move
        v = np.delete(v, take)
    return grid*step
