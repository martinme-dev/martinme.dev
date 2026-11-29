"""Tests for the Monterrey empty-homes map.

    python3 scripts/cartogram/test_empty_homes.py

It needs nothing but the repository and Python's standard library. ShippedFiles checks that the
three files the site ships agree with each other, with the totals INEGI printed for Nuevo Leon and
with a few tracts copied from INEGI's file. Generator checks the script's arithmetic on the same
tracts. ASSETS_DIR points the first group at another copy of the files.
"""
import csv
import json
import math
import os
import sys
import unittest
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
ASSETS = Path(os.environ.get('ASSETS_DIR', HERE.parents[1] / 'src/assets/monterrey'))

# INEGI, Censo de Poblacion y Vivienda 2020, "Presentacion de resultados. Nuevo Leon", slide
# "Viviendas particulares, habitadas, deshabitadas y de uso temporal": 2 037 261 private homes,
# of them 1 655 256 inhabited, 286 185 uninhabited and 95 820 of temporary use.
PRINTED = {'homes': 2037261, 'inhabited': 1655256, 'empty': 286185, 'temporary': 95820}
# The same file's slide "Viviendas habitadas, con entrevista y sin entrevista": 109 838 without one.
PRINTED_WITHOUT_INTERVIEW = 109838
# "Metropolis de Mexico 2020" (SEDATU, CONAPO, INEGI), cuadro A.19.1.01: 16 municipios, 5 322 117 people.
PRINTED_2020_PEOPLE = 5322117
METRO = ['001', '006', '009', '010', '012', '018', '019', '021', '025', '026',
         '031', '039', '041', '045', '046', '047', '048', '049']

# Eight tracts as INEGI's file has them ("Principales resultados por AGEB y manzana urbana", Nuevo Leon,
# read on 2026-11-27), and the row each must give. A star is a count INEGI withholds.
#   key: (municipio, POBTOT, TVIVPAR, VIVPAR_HAB, TVIVPARHAB, VIVPAR_DES, VIVPAR_UT), row in the CSV
TRACTS = {
    # 279 inhabited homes had no interview: 68 of 428 are uninhabited, not 68 of 149
    '1901900010399': (('San Pedro Garza García', '1162', '149', '81', '360', '68', '0'), ['1162', '428', '68', '15.9']),
    '190390001281A': (('Monterrey', '327', '21', '7', '95', '14', '0'), ['327', '109', '14', '12.8']),
    # a real zero stays a zero
    '1901900010596': (('San Pedro Garza García', '34', '7', '7', '7', '0', '0'), ['34', '7', '0', '0.0']),
    # no homes at all: zeros, and no share
    '1900600010973': (('Apodaca', '0', '0', '0', '0', '0', '0'), ['0', '0', '0', '']),
    # everything withheld but the people
    '1900100010055': (('Abasolo', '10', '*', '*', '*', '*', '*'), ['10', '', '', '']),
    # only the uninhabited count withheld: the total stays, the share does not
    '1900600012062': (('Apodaca', '219', '60', '59', '59', '*', '0'), ['219', '60', '', '']),
    # TVIVPAR is published, but a part of the total is not: no total
    '1904900010650': (('Santiago', '8', '12', '*', '3', '*', '8'), ['8', '', '', '']),
    # 197 of 400 is 49.25: a tie, rounded up as the page's own rounding does
    '1901001310162': (('El Carmen', None, None, None, None, None, None), [None, '400', '197', '49.3']),
}


def share(empty, homes):
    """Uninhabited over all private homes, to one decimal, ties up. Written apart from the script's own."""
    if empty is None or not homes:
        return None
    return float((Decimal(1000 * empty) / Decimal(homes)).quantize(Decimal(1), rounding=ROUND_HALF_UP) / 10)


def percentile(values, q):
    """Linear interpolation between closest ranks, as numpy.percentile does by default."""
    ordered = sorted(values)
    h = (len(ordered) - 1) * q / 100
    lo = math.floor(h)
    hi = min(lo + 1, len(ordered) - 1)
    return ordered[lo] + (h - lo) * (ordered[hi] - ordered[lo])


def cell(text):
    return None if text == '' else int(text)


class ShippedFiles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.summary = json.loads((ASSETS / 'empty-homes.json').read_text(encoding='utf-8'))
        with open(ASSETS / 'casas-deshabitadas-ageb.csv', encoding='utf-8-sig', newline='') as f:
            cls.header, *cls.rows = list(csv.reader(f))
        cls.topo = json.loads((ASSETS / 'empty-homes.topo.json').read_text(encoding='utf-8'))

    def test_the_state_totals_are_the_ones_inegi_printed(self):
        state = self.summary['state']
        self.assertEqual(state['homes'], PRINTED['homes'])
        self.assertEqual(state['empty'], PRINTED['empty'])
        self.assertEqual(state['share'], 14.0)
        self.assertEqual(state['without_interview'], PRINTED_WITHOUT_INTERVIEW)

    def test_every_share_is_uninhabited_over_all_private_homes(self):
        for row in [self.summary['state'], self.summary['metro'], *self.summary['municipios']]:
            self.assertEqual(row['share'], share(row['empty'], row['homes']), row)
            self.assertLess(row['empty'], row['homes'])

    def test_the_metro_is_the_sum_of_its_18_municipios(self):
        metro, municipios = self.summary['metro'], self.summary['municipios']
        self.assertEqual(sorted(m['id'] for m in municipios), METRO)
        self.assertEqual(metro['municipios'], 18)
        for key in ('homes', 'empty'):
            self.assertEqual(metro[key], sum(m[key] for m in municipios), key)
        self.assertLess(metro['homes'], self.summary['state']['homes'])
        self.assertLess(metro['without_interview'], self.summary['state']['without_interview'])

    def test_the_2020_delimitation_is_the_same_zone_without_abasolo_and_hidalgo(self):
        later, metro = self.summary['metro_2020'], self.summary['metro']
        self.assertEqual(sorted(later['left_out']), ['Abasolo', 'Hidalgo'])
        out = [m for m in self.summary['municipios'] if m['name'] in later['left_out']]
        self.assertEqual(len(out), 2)
        self.assertEqual(later['municipios'], metro['municipios'] - 2)
        self.assertEqual(later['people'], PRINTED_2020_PEOPLE)
        for key in ('homes', 'empty'):
            self.assertEqual(later[key], metro[key] - sum(m[key] for m in out), key)
        self.assertEqual(later['share'], share(later['empty'], later['homes']))

    def test_municipios_come_in_order_of_uninhabited_homes(self):
        counts = [m['empty'] for m in self.summary['municipios']]
        self.assertEqual(counts, sorted(counts, reverse=True))

    def test_the_csv_says_it_is_utf8_so_a_spreadsheet_reads_its_accents(self):
        self.assertEqual((ASSETS / 'casas-deshabitadas-ageb.csv').read_bytes()[:3], b'\xef\xbb\xbf')

    def test_known_tracts_carry_inegis_figures(self):
        rows = {r[0]: r for r in self.rows}
        for key, ((name, *_), expected) in TRACTS.items():
            got = rows[key]
            self.assertEqual(got[1], name, key)
            for i, value in enumerate(expected, start=2):
                if value is not None:
                    self.assertEqual(got[i], value, f'{key}, column {self.header[i]}')

    def test_the_csv_has_one_row_per_tract(self):
        self.assertEqual(self.header, ['cvegeo', 'municipio', 'habitantes', 'viviendas_particulares',
                                       'deshabitadas', 'porcentaje_deshabitadas'])
        keys = [r[0] for r in self.rows]
        self.assertEqual(len(keys), self.summary['tracts']['count'])
        self.assertEqual(keys, sorted(set(keys)))
        names = {m['id']: m['name'] for m in self.summary['municipios']}
        for key, name, *_ in self.rows:
            self.assertEqual(len(key), 13, key)
            self.assertEqual(key[:2], '19', key)
            self.assertEqual(name, names[key[2:5]], key)

    def test_a_csv_share_is_never_a_guess(self):
        """A share only where INEGI publishes both counts; blank otherwise, and a zero is a real zero."""
        not_published = no_homes = 0
        for key, _, _, homes, empty, pct in self.rows:
            homes, empty = cell(homes), cell(empty)
            if homes == 0:
                no_homes += 1
                self.assertEqual(pct, '', key)
            elif homes is None or empty is None:
                not_published += 1
                self.assertEqual(pct, '', key)
            else:
                self.assertLessEqual(empty, homes, key)
                self.assertEqual(pct, str(share(empty, homes)), key)
        tracts = self.summary['tracts']
        self.assertEqual(not_published, tracts['not_published'])
        self.assertEqual(no_homes, tracts['no_homes'])
        self.assertEqual(sum(cell(r[4]) or 0 for r in self.rows), tracts['empty_published'])

    def test_the_color_range_and_the_median_come_from_the_csv(self):
        shares = [float(r[5]) for r in self.rows if r[5] != '']
        tracts = self.summary['tracts']
        self.assertEqual(tracts['median_share'], round(percentile(shares, 50), 1))
        self.assertEqual(tracts['domain'], [round(percentile(shares, 2), 1), round(percentile(shares, 98), 1)])

    def test_tracts_never_add_up_to_more_than_their_municipio(self):
        """Urban tracts are a part of each municipio: its rural homes and its withheld tracts are missing."""
        for m in self.summary['municipios']:
            mine = [r for r in self.rows if r[0][2:5] == m['id']]
            self.assertLessEqual(sum(cell(r[3]) or 0 for r in mine), m['homes'], m['name'])
            self.assertLessEqual(sum(cell(r[4]) or 0 for r in mine), m['empty'], m['name'])

    def test_the_map_file_carries_the_same_numbers_as_the_csv(self):
        shapes = {g['properties']['id']: g['properties'] for g in self.topo['objects']['tracts']['geometries']}
        self.assertEqual(len(shapes), len(self.topo['objects']['tracts']['geometries']))
        self.assertEqual(sorted(shapes), [r[0] for r in self.rows])
        for key, _, people, homes, empty, _ in self.rows:
            self.assertEqual(shapes[key], {'id': key, 'mun': key[2:5], 'people': cell(people),
                                           'homes': cell(homes), 'empty': cell(empty)}, key)
        outlines = sorted(g['properties']['id'] for g in self.topo['objects']['municipios']['geometries'])
        self.assertEqual(outlines, METRO)


class Generator(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(HERE))
        sys.dont_write_bytecode = True  # leave no __pycache__ beside the scripts
        import empty_homes
        cls.g = empty_homes

    def row(self, **counts):
        return {'POBTOT': 0, 'TVIVPAR': 0, 'VIVPAR_HAB': 0, 'TVIVPARHAB': 0, 'VIVPAR_DES': 0, 'VIVPAR_UT': 0, **counts}

    def test_homes_adds_back_the_inhabited_homes_without_an_interview(self):
        # INEGI's own state row: TVIVPAR leaves 109,838 inhabited homes out.
        state = self.row(TVIVPAR=1927423, VIVPAR_HAB=1545418, TVIVPARHAB=1655256, VIVPAR_DES=286185, VIVPAR_UT=95820)
        self.assertEqual(self.g.homes(state), PRINTED['homes'])
        self.assertEqual(self.g.homes(state), PRINTED['inhabited'] + PRINTED['empty'] + PRINTED['temporary'])
        self.assertEqual(self.g.without_interview(state), PRINTED_WITHOUT_INTERVIEW)

    def test_homes_is_unknown_when_inegi_withholds_a_part(self):
        published = self.row(TVIVPAR=40, VIVPAR_HAB=30, TVIVPARHAB=35)
        self.assertEqual(self.g.homes(published), 45)
        for hidden in ('TVIVPAR', 'VIVPAR_HAB', 'TVIVPARHAB'):
            self.assertIsNone(self.g.homes({**published, hidden: None}), hidden)

    def test_homes_can_be_zero_and_then_there_is_no_share(self):
        empty_land = self.row()
        self.assertEqual(self.g.homes(empty_land), 0)
        self.assertIsNone(self.g.share(0, self.g.homes(empty_land)))

    def test_a_tract_where_nobody_was_interviewed_still_has_homes(self):
        # 88 inhabited homes without an interview, 14 uninhabited, 7 with one: 14 of 109, not 14 of 21.
        tract = self.row(TVIVPAR=21, VIVPAR_HAB=7, TVIVPARHAB=95, VIVPAR_DES=14, VIVPAR_UT=0)
        self.assertEqual(self.g.homes(tract), 109)
        self.assertEqual(self.g.share(tract['VIVPAR_DES'], self.g.homes(tract)), 12.8)

    def test_inegis_tracts_give_the_rows_the_csv_must_have(self):
        columns = ('POBTOT', 'TVIVPAR', 'VIVPAR_HAB', 'TVIVPARHAB', 'VIVPAR_DES', 'VIVPAR_UT')
        for key, ((name, *cells), expected) in TRACTS.items():
            if None in cells:
                continue
            tract = {column: self.g.number(cell) for column, cell in zip(columns, cells)}
            row = self.g.csv_row(key, name, tract)
            self.assertEqual(['' if v is None else str(v) for v in row], [key, name, *expected], key)

    def test_share_rounds_a_tie_up_as_the_page_does(self):
        # the page formats 100 * empty / homes itself, and a browser rounds 49.25 to 49.3
        for empty, homes, expected in ((197, 400, 49.3), (21, 400, 5.3), (4, 64, 6.3), (49, 400, 12.3), (1, 3, 33.3), (2, 3, 66.7)):
            self.assertEqual(self.g.share(empty, homes), expected, (empty, homes))
        self.assertEqual(self.g.share(286185, 2037261), 14.0)

    def test_share_keeps_a_real_zero_and_never_invents_one(self):
        self.assertEqual(self.g.share(0, 50), 0.0)
        self.assertIsNone(self.g.share(None, 50))
        self.assertIsNone(self.g.share(3, None))
        self.assertIsNone(self.g.share(0, 0))

    def test_number_reads_a_count_or_a_withheld_cell_and_stops_at_anything_else(self):
        self.assertEqual(self.g.number('286185'), 286185)
        self.assertEqual(self.g.number('0'), 0)
        self.assertIsNone(self.g.number('*'))
        # "N/D" is not confidentiality. The file has none in these columns, and the page says "reserva
        # por confidencialidad": if one ever appears, the page's words have to change first.
        for cell in ('N/D', '1,234', '', '-3', '2.5'):
            with self.assertRaises(AssertionError, msg=cell):
                self.g.number(cell)

    def test_the_printed_totals_stop_a_wrong_state_row(self):
        good = self.row(TVIVPAR=1927423, VIVPAR_HAB=1545418, TVIVPARHAB=1655256, VIVPAR_DES=286185, VIVPAR_UT=95820)
        self.g.check_printed(good)
        for column in ('TVIVPAR', 'VIVPAR_HAB', 'TVIVPARHAB', 'VIVPAR_DES', 'VIVPAR_UT'):
            with self.assertRaises(AssertionError, msg=column):
                self.g.check_printed({**good, column: good[column] + 1})


if __name__ == '__main__':
    unittest.main()
