"""Small, local tests of the mathematics. Run with Python and -IB."""
from fractions import Fraction
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from fit import compile_field, velocity, encode, radius_squared, sample
from motion import apart, possible, candidates, certify, dyadic
from anchors import square_diagonals
from city import check_city
from metro import targets_for, target_summary
from corrections import crossings, separate, clearance, untangle, round_areas
from verify import incidence, check_plane, integer_arcs
from planes import decode
from mesh import Mesh


class MotionTests(unittest.TestCase):
    def test_crossing_between_good_endpoints(self):
        first = np.array([[5, -1], [0, 0], [10, 0]])
        last = np.array([[5, 99], [0, 0], [10, 0]])
        edge = np.array([[1, 2]])
        with self.assertRaisesRegex(ValueError, "Point 0"):
            certify(first, last, edge)
        pairs = candidates(first, last, edge)
        _, t = crossings(first.astype(float), last.astype(float), pairs)
        np.testing.assert_allclose(t, [.01])
        fixed = untangle(first.astype(float), last.astype(float), pairs, 1., 100., 10)
        self.assertGreater(clearance(fixed, pairs)[2].min(), .1)
        self.assertEqual(len(crossings(first, fixed, pairs)[0]), 0)

    def test_double_root_tangent_collapsed_and_collinear(self):
        # Point on the line at t=1/3 only. (3t-1)^2 has Bernstein coefficients 1,-2,4.
        with self.assertRaises(ValueError):
            apart((1, -2, 4), (-1, -1, -1))
        with self.assertRaisesRegex(ValueError, "collapses"):
            certify(np.array([[0, 0], [7, 0]]), np.array([[1, 0], [0, 0]]), np.array([[0, 1]]))
        with self.assertRaisesRegex(ValueError, "Point"):
            certify(np.array([[-1, 0], [0, 0], [5, 0]]),
                    np.array([[8, 0], [0, 0], [5, 0]]), np.array([[1, 2]]))
        # Collinear beyond the edge is harmless.
        self.assertEqual(apart((0, 0, 0), (2, 3, 4)), 0)

    def test_valid_bend_needs_subdivision(self):
        self.assertGreater(apart((2, -1, 2), (-1, -2, -3)), 0)
        a = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
        b = np.array([[3, 0], [3, 1], [2, 1], [2, 0]])
        edges = np.array([[0, 1], [1, 2], [2, 3], [3, 0]])
        certify(a, b, edges)
        with self.assertRaises(ValueError):
            certify(a, b*(2**30), edges)

    def test_boxes_against_exact_fractions(self):
        rng = np.random.default_rng(75)
        a, b = rng.integers(-500_000_000, 500_000_000, (2, 500, 4))
        i = np.arange(len(a))
        p = np.sort(np.stack([a, b]), axis=0)
        q = p[:, ::-1]
        flags = possible(p, q, i, i)
        for k in i:
            lo, hi = Fraction(0), Fraction(1)
            for row in (p[1,k]-q[0,k], q[1,k]-p[0,k]):
                for x, y in zip(row[:2].tolist(), row[2:].tolist()):
                    if y > x:
                        lo = max(lo, Fraction(-x, y-x))
                    elif x > y:
                        hi = min(hi, Fraction(x, x-y))
                    elif x < 0:
                        hi = -1
            self.assertEqual(flags[k], lo <= hi)

    def test_tree_does_not_drop_a_pair(self):
        rng = np.random.default_rng(100)
        for n, m in ((12, 5), (5, 8), (7, 7), (32, 31), (65, 48)):
            a, b = rng.integers(-30, 30, (2, n, 2))
            edges = np.array([rng.choice(n, 2, replace=False) for _ in range(m)])
            coords = np.column_stack([a, b])
            boxes = coords[edges]
            i, j = np.indices((n, m)).reshape(2, -1)
            ok = possible((coords, coords), (boxes.min(axis=1), boxes.max(axis=1)), i, j)
            expect = sorted((x, *edges[y]) for x, y in zip(i[ok], j[ok]) if x not in edges[y])
            self.assertEqual(sorted(map(tuple, candidates(a, b, edges))), expect)


class GeometryTests(unittest.TestCase):
    def test_gaps_and_shared_endpoints(self):
        land = np.array([[0., .001], [-2., 0.], [2., 0.]])
        pairs = np.array([[0, 1, 2]])
        moved = separate(land, pairs, .5)
        q, normal, height = clearance(moved, pairs)
        np.testing.assert_allclose(q, [.5])
        self.assertGreater(normal[0, 1], 0)
        self.assertAlmostEqual(height[0], .5, places=6)
        arcs = [np.array([[0, 0], [2, 1]]), np.array([[2, 1], [4, -1]])]
        self.assertEqual(len(incidence(arcs)[1]), 3)
        with self.assertRaisesRegex(ValueError, "interior point"):
            incidence(arcs + [np.array([[7, 2], [2, 1], [3, 1]])])

    def test_export_and_roundtrip(self):
        line = np.array([[5., -4.], [6007., 3001.]])
        points = sample(line)
        np.testing.assert_array_equal(points[[0, -1]], line)
        self.assertLessEqual(np.linalg.norm(np.diff(points, axis=0), axis=1).max(), 3000)
        order = np.r_[np.arange(len(points)), np.arange(len(points))[::-1]]
        obj = encode(points, order, [len(points)], 1/64)
        arcs = decode(obj)
        np.testing.assert_allclose(arcs[0], points, atol=1/128)
        np.testing.assert_array_equal(arcs[0], arcs[1][::-1])
        obj["transform"]["scale"][1] = .5
        with self.assertRaisesRegex(ValueError, "positive scale"):
            integer_arcs(obj)
        with self.assertRaisesRegex(ValueError, "Open ring"):
            check_plane([line], [{"arcs":[[0]], "type":"Polygon"}])

    def test_radius_derivative(self):
        points = np.array([[0., 2.], [4., 1.], [-2., 7.]])
        rows, weights = np.zeros(3, int), np.array([.125, .25, .625])
        _, gradient = radius_squared(points, rows, weights)
        direction = np.array([[.4, 1.], [.1, -.1], [0., 1.]])
        changes = [radius_squared(points+d*direction, rows, weights)[0] for d in (1e-5, -1e-5)]
        self.assertAlmostEqual(float(((changes[0]-changes[1])/2e-5)[0]),
                               float(np.sum(gradient*direction)), places=7)

    def test_one_step_transfers_area_once(self):
        # If the central point moves left one unit, 10 square units transfer.
        pts = np.array([[10., 0.], [11., 10.], [10., 20.], [0., 20.], [0., 0.],
                        [20., 0.], [20., 20.]])
        idx = np.array([0, 1, 2, 2, 3, 4, 0, 0, 5, 6, 2])
        geoms = [{"type":"Polygon", "arcs":[[0, 1]]},
                 {"type":"Polygon", "arcs":[[~0, 2]]}]
        mesh = Mesh(pts[idx], np.array([3, 7]), geoms)
        out = round_areas(pts, 1., np.array([[1, 4, 3]]), mesh, idx, np.array([40, 40]))
        np.testing.assert_array_equal(abs(mesh.signed_area(out[idx])), [200, 200])
        np.testing.assert_array_equal(out[[0, 2]], pts[[0, 2]])

    def test_smooth_field_satisfies_one_linear_constraint(self):
        x = np.array([[0., 0.], [100., 0.], [100., 100.], [0., 100.]])
        grad = np.array([[-50., -50.], [50., -50.], [50., 50.], [-50., 50.]])
        with tempfile.TemporaryDirectory() as d:
            field = compile_field(d)
            v = velocity(field, x, np.arange(4), np.zeros(4, int), [grad],
                         [np.array([100.])], [.01], 0)
            self.assertAlmostEqual(float((v*grad).sum()), 100/1.01, places=6)
            with self.assertRaisesRegex(ValueError, "Bad vertex"):
                velocity(field, x, np.arange(4)+1, np.zeros(4, int), [grad],
                         [np.array([100.])], [.01], 0)


class CityTests(unittest.TestCase):
    def setUp(self):
        self.records = [{"type": "Polygon", "arcs": [[0]], "properties": {"id": "a"}}]
        self.pts = np.array([[2., 2.], [6., 2.], [6., 6.], [2., 6.]])
        self.base = {"objects": {"tracts": {"geometries": self.records}}, **self.square(0)}
        self.info = {"people": ({"a": 123},), "empty": ({"a": 8},)}

    def square(self, rotation):
        return encode(np.roll(self.pts, rotation, axis=0), np.array([0, 1, 2, 3, 0]), [], 1/64)

    def check(self, obj):
        return check_city(self.base, self.records, ["a"], self.info, obj)

    def test_three_pairs_not_just_two(self):
        obj = {**self.base, "shapes": {"people": self.square(1), "empty": self.square(0)}}
        report = self.check(obj)
        for k in ("decoded", "screen_324", "screen_1014"):
            self.assertEqual(set(report[k]), {"land_people", "land_empty", "people_empty"})
        # A quarter turn either way is safe from land. Interpolating directly
        # between those endpoints is a half turn, collapsing every edge.
        obj["shapes"]["empty"] = self.square(-1)
        with self.assertRaisesRegex(ValueError, "collapses"):
            self.check(obj)

    def test_grid_and_ids_cannot_change(self):
        obj = {**self.base, "shapes": {"people": self.square(1), "empty": self.square(0)}}
        with self.assertRaisesRegex(ValueError, "census IDs"):
            self.check({**obj, "objects": {}})
        obj["shapes"]["empty"]["transform"]["scale"][0] *= 2
        with self.assertRaisesRegex(ValueError, "grid"):
            self.check(obj)

    def test_broad_phase_keeps_contacts_smaller_than_a_box_unit(self):
        p = np.array([[2., 4.-2**-44], [1., 4.], [3., 4.], [9., 9.]])
        q = p.copy()
        q[0, 1] = 4.+2**-43
        with self.assertRaisesRegex(ValueError, "Point 0"):
            certify(p, q, np.array([[1, 2]]), doubles=True)
        self.assertRaises(ValueError, dyadic, np.array([[1., np.nan]]))
        self.assertRaises(ValueError, dyadic, np.array([[1., 2.**-400]]))

    def test_two_terrain_diagonals_use_fixed_tract_offsets(self):
        a = np.array([[0, 0], [2500, 0], [0, 2500], [2500, 2500]])
        faces = square_diagonals(a, 5)
        self.assertEqual(set(map(tuple, faces)), {(5, 6, 8), (8, 7, 5), (6, 8, 7), (7, 5, 6)})
        self.assertEqual(len(square_diagonals(a[1:], 5)), 0)

    def test_a_missing_number_and_a_zero_get_the_floor_for_drawing_only(self):
        rows = {"a": {"VIVPAR_DES": "*"}, "b": {"VIVPAR_DES": "0"}, "c": {"VIVPAR_DES": "5000"}}
        targets, raw, floor = targets_for("VIVPAR_DES", list(rows), rows)
        stats = target_summary("VIVPAR_DES", targets, raw, floor)
        self.assertIsNone(raw["a"])
        self.assertEqual(raw["b"], 0)
        self.assertEqual(targets["a"], targets["b"])
        self.assertGreater(floor, 0)
        self.assertEqual(stats["total"], 5000)
        self.assertEqual(stats["unknown_tracts"], 1)
        self.assertEqual(stats["tracts_floored"], 2)


if __name__ == "__main__":
    unittest.main()
