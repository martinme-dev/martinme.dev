"""Check every instant of a straight-line change of coordinates.

A first crossing of two disjoint, moving straight edges requires a vertex
to touch the other edge. Also check the remote endpoint of an incident edge.
Each pair is either excluded by boxes or by signs of two quadratic polynomials.
Reject unresolved cases. All certificate arithmetic on the integer grids is exact.
"""
import numpy as np


def order(points):
    """Nearby leaves make tight boxes. Their order cannot affect correctness."""
    width = np.maximum(np.ptp(points, axis=0), 1)
    x, y = np.rint((points - points.min(axis=0))/width*65535).astype(np.int64).T

    def spread(bits):
        for shift, mask in ((8, 0x00ff00ff), (4, 0x0f0f0f0f), (2, 0x33333333), (1, 0x55555555)):
            bits = (bits | (bits << shift)) & mask
        return bits

    return np.argsort(spread(x) | (spread(y) << 1), kind="stable")


def tree(first, last, edges, pad):
    # A box at any instant lies inside the interpolated endpoint boxes.
    lower = np.column_stack([first, last])
    upper = lower
    if pad:
        lower, upper = lower - pad, upper + pad
    if edges is not None:
        lower, upper = lower[edges].min(axis=1), upper[edges].max(axis=1)
    center = lower + upper
    index = order(center[:, :2] + center[:, 2:])
    low, high = lower[index], upper[index]
    levels = [(low, high)]
    while len(low) > 1:
        start = np.arange(0, len(low), 2)
        low = np.minimum.reduceat(low, start)
        high = np.maximum.reduceat(high, start)
        levels.append((low, high))
    return index, levels


def possible(left, right, i, j):
    """Intersect the four time intervals in which two moving boxes overlap.

    Each must satisfy a*(1-t) + b*t >= 0. Compare rational bounds by
    cross multiplication. When verifying, each axis spans less than 2^30
    on either grid, so the largest product stays below 2^62.
    """
    x, y = left
    u, v = right
    forward, reverse = y[i] - u[j], v[j] - x[i]
    lo, hi = np.zeros(len(i), dtype=x.dtype), np.ones(len(i), dtype=x.dtype)
    ld, hd = hi.copy(), hi.copy()
    ok = np.ones(len(i), dtype=bool)
    for diff in (forward, reverse):
        for k in (0, 1):
            a, b = diff[:, k], diff[:, k+2]
            ok &= (a >= 0) | (b >= 0)
            later = (a < 0) & (-a*ld > lo*(b-a))
            lo, ld = np.where(later, -a, lo), np.where(later, b-a, ld)
            earlier = (b < 0) & (a*hd < hi*(a-b))
            hi, hd = np.where(earlier, a, hi), np.where(earlier, a-b, hd)
    return ok & (lo*hd <= hi*ld)


def children(i, j, count):
    if count == 1:
        return i, j
    a, b = np.r_[2*i, 2*i+1], np.r_[j, j]
    if count % 2:
        keep = a < count
        return a[keep], b[keep]
    return a, b


def candidates(first, last, edges, pad=0):
    """Return triples (point, start, end) that might meet at some common t."""
    points, p = tree(first, last, None, pad)
    lines, q = tree(first, last, edges, pad)
    i = j = np.zeros(1, dtype=np.int64)
    for level in range(max(len(p), len(q))-2, -1, -1):
        left, right = p[min(level, len(p)-1)], q[min(level, len(q)-1)]
        i, j = children(i, j, len(left[0]))
        j, i = children(j, i, len(right[0]))
        if level == 0:
            free = (points[i] != edges[lines[j], 0]) & (points[i] != edges[lines[j], 1])
            i, j = i[free], j[free]
        if not len(i):
            break
        keep = []
        for k in range(0, len(i), 120_000):
            part = slice(k, k+120_000)
            keep.append(possible(left, right, i[part], j[part]))
        ok = np.concatenate(keep)
        i, j = i[ok], j[ok]
    return np.column_stack((points[i], edges[lines[j]])) if len(i) else np.empty((0, 3), dtype=int)

def split(coefficients):
    """Bisect a quadratic in the Bernstein basis. Multiply both halves by four."""
    a, b, c = coefficients
    mid = a + 2*b + c
    return (4*a, 2*(a+b), mid), (mid, 2*(b+c), 4*c)


def apart(turn, dot, depth=0):
    # The point can be on the segment only if the turn vanishes and the
    # two endpoint directions have non-positive dot product.
    if min(turn) > 0 or max(turn) < 0 or min(dot) > 0:
        return depth
    if depth >= 48 or (turn[0] == 0 and dot[0] <= 0) or (turn[-1] == 0 and dot[-1] <= 0):
        raise ValueError("Contact or unresolved interval")
    # Include the midpoint test to avoid expanding a persistent contact.
    l, r = split(turn)
    a, b = split(dot)
    return max(apart(l, a, depth+1), apart(r, b, depth+1))


def dyadic(plane):
    """Represent decoded Float64 coordinates exactly on one integer grid."""
    if plane.dtype != np.float64 or not np.all(np.isfinite(plane)):
        raise ValueError("Expected finite doubles")
    _, powers = np.frexp(plane[plane != 0])
    if not len(powers):
        return np.zeros_like(plane, dtype=np.int64)
    scale = int(53-powers.min())
    values = np.ldexp(plane, scale)
    if (abs(values) >= 2**60).any() or not np.all(values == np.rint(values)):
        raise ValueError("Floating point range too wide for an exact grid")
    return values.astype(np.int64)


def boxes(x):
    # Round the broad phase down to < 28 bits and pad by one. This is a
    # conservative enclosure. The final polynomial test retains every bit.
    shifted = x-x.min(axis=0)
    return shifted >> max(0, int(shifted.max()).bit_length()-28)


def certify(first, last, edges, *, doubles=False):
    """Return work counts. Requires a valid starting drawing of closed rings."""
    if first.shape != last.shape or first.ndim != 2 or first.shape[1] != 2:
        raise ValueError("Expected two matching planes")
    if doubles:
        first, last = dyadic(first), dyadic(last)
    for plane in (first, last):
        if doubles:
            continue
        if plane.dtype != np.int64 or plane.min() < -(2**31) or plane.max() > 2**31:
            raise ValueError("Use bounded 64-bit integer coordinates")
        if np.ptp(plane, axis=0).max() >= 2**30:
            raise ValueError("Coordinates too wide for the box products")
    if len(edges) == 0 or edges.min() < 0 or edges.max() >= len(first):
        raise ValueError("Missing edge or point")
    # Even an isolated edge must not shrink through zero.
    i, j = edges.T
    a, b = first[i]-first[j], last[i]-last[j]
    # Convert to Python integers before any products on the wider grids.
    for (x, y), (u, v) in zip(a.tolist(), b.tolist(), strict=True):
        if x*v == y*u and x*u+y*v <= 0:
            raise ValueError("A border segment collapses")
    possible_pairs = (candidates(boxes(first), boxes(last), edges, pad=1) if doubles
                      else candidates(first, last, edges))
    depth = 0
    for i, j, k in possible_pairs.tolist():
        u, v = (first[i]-first[j]).tolist(), (first[i]-first[k]).tolist()
        x, y = (last[i]-last[j]).tolist(), (last[i]-last[k]).tolist()

        def coefficients(f):
            return 2*f(u, v), f(u, y)+f(x, v), 2*f(x, y)

        turn = coefficients(lambda p, q: p[0]*q[1] - p[1]*q[0])
        dot = coefficients(lambda p, q: p[0]*q[0] + p[1]*q[1])
        try:
            depth = max(depth, apart(turn, dot))
        except ValueError as exc:
            raise ValueError(f"Point {i} and segment {j} to {k}") from exc
    return {"triples": len(possible_pairs), "deepest_split": depth}
