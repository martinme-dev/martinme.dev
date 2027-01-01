"""Compare the two maps and their bilingual definitions without downloading INEGI or running GIS tools."""
import json
import unittest
from pathlib import Path

from measures import EMPTY, INTERNET, MEXICO, MONTERREY, SCHOOLING

ASSETS = Path(__file__).resolve().parents[2] / 'src/assets'


class MeasureTests(unittest.TestCase):
    def test_internet_uses_only_homes_with_recorded_characteristics(self):
        row = {'VPH_INTER': '15', 'VIVPARH_CV': '24', 'TVIVPAR': '100', 'POBTOT': '230'}
        self.assertEqual(INTERNET.read(row), 62.5)

    def test_an_average_is_already_an_observation(self):
        self.assertEqual(SCHOOLING.read({'GRAPROES': '9.74'}), 9.74)
        self.assertIsNone(SCHOOLING.read({'GRAPROES': 'N/D'}))

    def test_missing_and_zero_are_distinct(self):
        for value, total, expected in [('0', '2', 0.0), ('*', '2', None), ('1', '*', None), ('0', '0', None)]:
            self.assertEqual(INTERNET.read({'VPH_INTER': value, 'VIVPARH_CV': total}), expected)
        for invalid in ['unrecognized cell', 'nan', 'inf', '-1']:
            with self.assertRaises(ValueError):
                INTERNET.read({'VPH_INTER': invalid, 'VIVPARH_CV': '2'})

    def test_all_homes_includes_those_without_an_interview(self):
        row = {'TVIVPAR': '149', 'TVIVPARHAB': '360', 'VIVPAR_HAB': '81', 'VIVPAR_DES': '68'}
        self.assertEqual(EMPTY.read(row), 15.89)
        for key in row:
            self.assertIsNone(EMPTY.read({**row, key: '*'}), key)


class MapAgreement(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.country = json.loads((ASSETS / 'cartogram/variables.json').read_text())
        cls.city = json.loads((ASSETS / 'monterrey-cartogram/variables.json').read_text())

    def test_published_definitions_and_order_match_catalogs_in_both_languages(self):
        for data, catalog in [(self.country, MEXICO), (self.city, MONTERREY)]:
            measures = data['variables']
            self.assertEqual(len({v['id'] for v in measures}), len(catalog))
            for actual, (group, measure) in zip(measures, catalog, strict=True):
                for key, expected in measure.metadata(group).items():
                    self.assertEqual(actual[key], expected, (measure.id, key))
                self.assertTrue(actual['label_es'] and actual['description_es'])

    def test_municipio_rows_in_iter_agree_with_the_independent_urban_tract_file(self):
        national = self.country['municipios']
        metro = self.city['municipio_values']
        shared = national.keys() & metro.keys()
        self.assertEqual(shared, {'internet', 'car', 'computer', 'highschool', 'formal',
                                  'schooling', 'age65', 'uninsured'})
        self.assertEqual(len(self.city['municipios']), 18)
        by_id = {code: i for i, code in enumerate(self.country['ids'])}
        for code in self.city['municipios']:
            for key in shared:
                self.assertEqual(national[key][by_id['19' + code]], metro[key][code], (key, code))
