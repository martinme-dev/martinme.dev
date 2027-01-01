"""Offline tests for the national map and the reliability notes on both maps."""
import json
import tempfile
import unittest
from pathlib import Path

from cartogram_checks import area_warnings, check_cache, engine_status

ASSETS = Path(__file__).resolve().parents[2] / 'src/assets'
LOG = ('Command: "/path with spaces/cartogram" "in.geojson" "pop.csv" "--skip_projection" '
       '"-S" "--id" "CVEGEO" "--area" "VALUE" "-N" "8192"\n'
       'Writing pop_cartogram.geojson\nTotal time: 200 ms')


class Checks(unittest.TestCase):
    def test_area_errors_are_relative_and_signed(self):
        self.assertEqual(area_warnings(['a', 'b'], [30, 70], [1, 1]), {'a': -40, 'b': 40})
        self.assertEqual(area_warnings(['a', 'b'], [95, 105], [2, 2]), {})
        self.assertEqual(area_warnings(['a', 'b'], [0, 1], [0.25, 0.75]), {'a': -100, 'b': 33.33})

    def test_rejects_bad_joins_and_totals(self):
        for ids, areas, sizes in [(['a', 'a'], [1, 2], [1, 2]), (['a'], [1, 2], [1]), (['a'], [1], [0]),
                                  (['a'], [float('nan')], [1]), (['a'], [0], [1])]:
            with self.assertRaises(ValueError):
                area_warnings(ids, areas, sizes)

    def test_complete_and_converged_are_different(self):
        self.assertTrue(engine_status(LOG, 'VALUE', ['-N', '8192']))
        self.assertFalse(engine_status(LOG + '\nERROR: Could not converge!', 'VALUE', ['-N', '8192']))
        with self.assertRaises(ValueError):
            engine_status(LOG.split('Total time:')[0], 'VALUE', ['-N', '8192'])

    def test_cache_requires_original_coordinates_counts_and_arguments(self):
        with tempfile.TemporaryDirectory() as folder:
            run = Path(folder)
            (run / 'in.geojson').write_text('{}')
            (run / 'engine.log').write_text(LOG.replace('VALUE', 'POBTOT'))
            (run / 'pop.csv').write_text('CVEGEO,POBTOT\n19006,656464\n')
            counts = {'19006': 656464}
            args = ['-N', '8192']
            self.assertTrue(check_cache(run, '{}', counts, 'POBTOT', args))
            for geo, targets, flags in [('[]', counts, args), ('{}', {'19006': 10}, args), ('{}', counts, [])]:
                with self.assertRaises(ValueError):
                    check_cache(run, geo, targets, 'POBTOT', flags)


class Assets(unittest.TestCase):
    def test_same_municipios_for_geometry_and_rates(self):
        path = ASSETS / 'cartogram'
        topo = json.loads((path / 'mexico.topo.json').read_text())
        data = json.loads((path / 'variables.json').read_text())
        stats = json.loads((path / 'metrics.json').read_text())['cartogram']
        rows = [g['properties'] for g in topo['objects']['municipios']['geometries']]
        ids = {r['id'] for r in rows}
        self.assertEqual(len(rows), len(ids))
        self.assertEqual(len(ids), 2469)
        self.assertEqual(sum(r['population'] for r in rows), 126014024)
        self.assertEqual(set(data['ids']), ids)
        self.assertEqual(len(data['ids']), len(ids))
        self.assertEqual(len(data['states']), 32)
        for v in data['variables']:
            self.assertEqual(len(data['municipios'][v['id']]), len(ids))
        self.assertEqual(list(map(len, topo['arcs'])), list(map(len, topo['cartogram']['arcs'])))
        self.assertLessEqual(set(stats['area_warnings_pct']), ids)
        self.assertLessEqual(set(stats['covered_pct']), ids)
        self.assertTrue(all(5 <= v <= 100 for v in stats['covered_pct'].values()))
        self.assertLessEqual(set(stats['state_warnings_pct']), set(data['states']))
        self.assertEqual(stats['invalid_polygons'], 0)
        self.assertEqual(stats['overlap_pct_of_area'], 0)
        self.assertLess(stats['area_error_max_pct'], 0.05)
        self.assertFalse(stats['state_warnings_pct'])
        self.assertFalse(stats['area_warnings_pct'])
        self.assertFalse(stats['covered_pct'])

    def test_metro_warnings_point_to_tracts(self):
        path = ASSETS / 'monterrey-cartogram'
        ids = set(json.loads((path / 'variables.json').read_text())['ids'])
        stats = json.loads((path / 'metrics.json').read_text())
        for shape in stats['shapes'].values():
            self.assertLessEqual(set(shape['area_warnings_pct']), ids)
            self.assertLessEqual(set(shape['covered_pct']), ids)
            self.assertTrue(all(5 <= v <= 100 for v in shape['covered_pct'].values()))
            self.assertLess(shape['max_pct'], 0.1)
            self.assertIn(shape['worst_tract'], ids)
            self.assertTrue(shape['passes_gates'])
            self.assertEqual(shape['invalid_polygons'], 0)
            self.assertEqual(shape['overlap_pct'], 0)
            self.assertFalse(shape['covered_pct'])
            self.assertFalse(shape['area_warnings_pct'])

    def test_terrain_passes_for_both_triangulations(self):
        path = ASSETS / 'monterrey-cartogram'
        stats = json.loads((path / 'basemap-metrics.json').read_text())
        layers = json.loads((path / 'basemap.json').read_text())
        self.assertTrue(stats['passes_gates'])
        self.assertEqual(layers['terrain_shapes'], ['land', 'people', 'empty'])
        self.assertEqual(stats['terrain_shapes'], layers['terrain_shapes'])
        for shape in ('people', 'empty'):
            for kind in ('folds', 'd3_folds'):
                self.assertLessEqual(stats[kind][shape]['visible_frame_pct'],
                                     stats['gates']['visible_folded_frame_pct'])


if __name__ == '__main__':
    unittest.main()
