"""Tests for the Monterrey cartogram's two shares of homes: uninhabited, and of temporary use.

    python3 scripts/cartogram/test_metro.py

They need nothing but the repository: they read the two data files that metro.py writes and check
them against tracts and municipios copied from INEGI's own file. ASSETS_DIR points them at another
copy of the files.

Why they exist: until 2026-11-29 both shares were divided by TVIVPAR, which INEGI's dictionary
says "excluye a las viviendas sin informacion de ocupantes". Every share was too high, and most
where few people answered the census.
"""
import json
import os
import unittest
from pathlib import Path

ASSETS = Path(os.environ.get('ASSETS_DIR', Path(__file__).resolve().parents[2] / 'src/assets/monterrey-cartogram'))

# Tracts as INEGI's file has them ("Principales resultados por AGEB y manzana urbana", Nuevo Leon,
# read on 2026-11-29). A star is a count INEGI withholds. All private homes are
# TVIVPAR + TVIVPARHAB - VIVPAR_HAB: the homes without an interview are added back.
#   key: (TVIVPAR, VIVPAR_HAB, TVIVPARHAB, VIVPAR_DES, VIVPAR_UT), share uninhabited, share temporary
TRACTS = {
    '1901900010399': ((149, 81, 360, 68, 0), 15.89, 0.0),      # 68 of 428 homes, not 68 of 149
    '190390001281A': ((21, 7, 95, 14, 0), 12.84, 0.0),         # 14 of 109, not 14 of 21
    '1903900010866': ((530, 401, 581, 37, 92), 5.21, 12.96),   # 92 of 710 are of temporary use
    '1901900010596': ((7, 7, 7, 0, 0), 0.0, 0.0),              # a real zero stays a zero
    '1900600010973': ((0, 0, 0, 0, 0), None, None),            # no homes: no share
    '1900100010055': (('*', '*', '*', '*', '*'), None, None),  # everything withheld
    '1900600012062': ((60, 59, 59, '*', 0), None, 0.0),        # only the uninhabited count withheld
    '1904900010650': ((12, '*', 3, '*', 8), None, None),       # a part of the total withheld: no total
}
# Municipios, whose rows equal ITER: uninhabited over all private homes.
MUNICIPIOS = {
    '039': ('Monterrey', 34274, 368609, 9.3),
    '019': ('San Pedro Garza García', 3044, 41213, 7.39),
    '031': ('Juárez', 37097, 181447, 20.45),
    '049': ('Santiago', 2641, 20773, 12.71),
}
ALL_HOMES = 'TVIVPAR + TVIVPARHAB - VIVPAR_HAB'


class ShippedFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.variables = json.loads((ASSETS / 'variables.json').read_text(encoding='utf-8'))
        cls.metrics = json.loads((ASSETS / 'metrics.json').read_text(encoding='utf-8'))
        ids = cls.variables['ids']
        cls.empty = dict(zip(ids, cls.variables['values']['empty']))
        cls.temporary = dict(zip(ids, cls.variables['values']['temporary']))
        cls.catalog = {v['id']: v for v in cls.variables['variables']}

    def test_geometry_and_values_refer_to_the_same_tract_in_each_position(self):
        geometry = json.loads((ASSETS / 'monterrey.topo.json').read_text(encoding='utf-8'))
        ids = [g['properties']['id'] for g in geometry['objects']['tracts']['geometries']]
        self.assertEqual(len(set(ids)), 2185)
        self.assertEqual(ids, self.variables['ids'])
        self.assertEqual([key[2:5] for key in ids], self.variables['tract_municipio'])
        self.assertEqual([key[-4:] for key in ids], self.variables['tract_code'])
        self.assertEqual(sum(self.variables['population']), self.metrics['shapes']['people']['total'])

    def test_each_expected_share_follows_from_inegis_counts(self):
        for key, (cells, empty, temporary) in TRACTS.items():
            total, interviewed, inhabited, uninhabited, occasional = cells
            homes = None if '*' in (total, inhabited, interviewed) else total + inhabited - interviewed
            for count, expected in ((uninhabited, empty), (occasional, temporary)):
                computed = None if count == '*' or not homes else round(100 * count / homes, 2)
                self.assertEqual(computed, expected, key)

    def test_known_tracts_have_their_share_of_all_private_homes(self):
        for key, (_, empty, temporary) in TRACTS.items():
            self.assertEqual(self.empty[key], empty, f'{key}, uninhabited')
            self.assertEqual(self.temporary[key], temporary, f'{key}, temporary use')

    def test_known_municipios_have_their_share_of_all_private_homes(self):
        values = self.variables['municipio_values']['empty']
        for code, (name, empty, homes, share) in MUNICIPIOS.items():
            self.assertEqual(self.variables['municipios'][code], name)
            self.assertEqual(round(100 * empty / homes, 2), share, name)
            self.assertEqual(values[code], share, name)

    def test_both_shares_say_what_they_divide_by(self):
        for vid in ('empty', 'temporary'):
            self.assertEqual(self.catalog[vid]['denominator'], ALL_HOMES, vid)

    def test_no_other_measure_divides_by_the_short_total(self):
        self.assertEqual([v['id'] for v in self.variables['variables'] if v['denominator'] == 'TVIVPAR'], [])

    def test_the_count_of_tracts_over_30_percent_comes_from_the_shares(self):
        over = sum(1 for v in self.empty.values() if (v or 0) > 30)
        self.assertEqual(self.metrics['insights']['tracts_over_30pct_empty'], over)
        self.assertEqual(over, 151)

    def test_a_tract_without_a_share_is_withheld_or_has_no_homes(self):
        insights = self.metrics['insights']
        none = sum(v is None for v in self.empty.values())
        self.assertEqual(none, insights['empty_suppressed'] + insights['tracts_without_homes'])
        self.assertEqual(none, self.catalog['empty']['not_published'])
        self.assertEqual((insights['empty_suppressed'], insights['tracts_without_homes']), (59, 64))

    def test_a_share_is_never_over_100_and_the_two_never_add_up_to_more(self):
        for key, empty in self.empty.items():
            temporary = self.temporary[key]
            for value in (empty, temporary):
                self.assertTrue(value is None or 0 <= value <= 100, key)
            if empty is not None and temporary is not None:
                self.assertLessEqual(empty + temporary, 100.01, key)

    def test_the_color_range_of_each_share_fits_its_values(self):
        for vid, values in (('empty', self.empty), ('temporary', self.temporary)):
            known = sorted(v for v in values.values() if v is not None)
            lo, hi = self.catalog[vid]['domain']
            self.assertTrue(known[0] <= lo < hi <= known[-1], vid)

    def test_the_counts_that_shape_the_map_did_not_change(self):
        # The cartogram is sized by counts, which were always right: only the shares were wrong.
        self.assertEqual(self.metrics['insights']['empty_homes'], 237948)
        self.assertEqual(self.metrics['shapes']['empty']['total'], 237948)
        self.assertEqual(self.metrics['insights']['tracts'], 2185)


if __name__ == '__main__':
    unittest.main()
