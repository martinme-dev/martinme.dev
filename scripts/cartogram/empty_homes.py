"""Monterrey's empty homes: the share of private homes uninhabited on census day, by urban tract (AGEB).

A plain map, not a cartogram: it shows where homes stand, so it keeps true geography and needs no engine.
Writes src/assets/monterrey/empty-homes.topo.json (tracts and municipio borders), empty-homes.json
(totals for the page), and casas-deshabitadas-ageb.csv (every tract, for anyone to reuse). Inputs come
from fetch.py. Fails loudly if a check fails.

Tract values are INEGI's own AGEB totals, never sums of blocks (blocks hide small counts). Where INEGI
suppresses a tract's count, the value is None and the map says "not published", never 0.

The share is uninhabited homes over ALL private homes, as INEGI prints it. The open data's own total,
TVIVPAR, leaves out the inhabited homes where the census got no interview (109,838 in Nuevo Leon, most
of them in the metro area), so dividing by it overstates every share, and by far the most where few
people answered. homes() adds them back.
"""
import csv
import glob
import json
import os
import subprocess
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(os.environ.get('CACHE_DIR', Path.home() / '.cache/martinme-cartogram'))
DATA, WORK = CACHE / 'data', CACHE / 'work'
OUT = Path(os.environ.get('OUT_DIR', ROOT / 'src/assets/monterrey'))

# The 18 municipios of the Zona Metropolitana de Monterrey in the delimitation that SEDATU, CONAPO and
# INEGI based on the Encuesta Intercensal 2015, which INEGI's 2020 census results use: their populations
# sum to 5,341,177, against the 5,341,171 it printed.
METRO = ['001', '006', '009', '010', '012', '018', '019', '021', '025', '026',
         '031', '039', '041', '045', '046', '047', '048', '049']
# The later delimitation, "Metropolis de Mexico 2020" by the same three (cuadros 5.2 and A.19.1.01),
# took Abasolo and Hidalgo out: 16 municipios and 5,322,117 people. The page gives its figures too.
NOT_IN_2020 = ['001', '047']
PRINTED_2020_PEOPLE = 5322117
COUNTS = ['POBTOT', 'TVIVPAR', 'VIVPAR_HAB', 'TVIVPARHAB', 'VIVPAR_DES', 'VIVPAR_UT']
# INEGI, Censo 2020, "Presentacion de resultados. Nuevo Leon", slide "Viviendas particulares, habitadas,
# deshabitadas y de uso temporal": all private homes, and the inhabited, uninhabited and temporary ones.
PRINTED = {'homes': 2037261, 'TVIVPARHAB': 1655256, 'VIVPAR_DES': 286185, 'VIVPAR_UT': 95820}
SIMPLIFY_INTERVAL_M = int(os.environ.get('SIMPLIFY_INTERVAL_M', 5))


def number(value):
    """A count, or None where INEGI withholds one for confidentiality ('*'). Its other mark, 'N/D' (not
    available), does not occur in these columns; if it ever does, the page's words must change first."""
    if value.isdigit():
        return int(value)
    assert value == '*', f'unexpected cell: {value!r}'
    return None


def tract_census():
    """INEGI's own rows at each level: tracts, urban localities, municipios, and the state."""
    path = DATA / 'nl/census/ageb_mza_urbana_19_cpv2020/conjunto_de_datos/conjunto_de_datos_ageb_urbana_19_cpv2020.csv'
    tracts, localities, municipios, state = {}, {}, {}, None
    with open(path, encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            if r['MZA'] != '000':
                continue  # a block
            row = {'name': r['NOM_MUN'], **{c: number(r[c]) for c in COUNTS}}
            if r['MUN'] == '000':
                state = row
            elif r['LOC'] == '0000':
                municipios[r['MUN']] = row
            elif r['AGEB'] == '0000':
                localities[r['MUN'] + r['LOC']] = row
            else:
                tracts[r['ENTIDAD'] + r['MUN'] + r['LOC'] + r['AGEB']] = row
    return tracts, localities, municipios, state


def iter_rows():
    path = glob.glob(str(DATA / 'iter/**/conjunto_de_datos_iter_00CSV20.csv'), recursive=True)[0]
    with open(path, encoding='utf-8-sig') as f:
        return {r['MUN']: {c: int(r[c]) for c in COUNTS}
                for r in csv.DictReader(f) if r['ENTIDAD'] == '19' and r['LOC'] == '0000'}


def without_interview(row):
    """Inhabited private homes with no data on their occupants: INEGI counts them, and TVIVPAR doesn't."""
    if row['TVIVPARHAB'] is None or row['VIVPAR_HAB'] is None:
        return None
    return row['TVIVPARHAB'] - row['VIVPAR_HAB']


def homes(row):
    """All private homes: inhabited (interviewed or not), uninhabited and of temporary use."""
    missing = without_interview(row)
    return None if missing is None or row['TVIVPAR'] is None else row['TVIVPAR'] + missing


def share(empty, homes):
    """Percent to one decimal, ties up: the page formats the same division in the browser, which rounds
    49.25 to 49.3, and round() would give 49.2."""
    if empty is None or not homes:
        return None
    return float((Decimal(1000 * empty) / Decimal(homes)).quantize(Decimal(1), rounding=ROUND_HALF_UP) / 10)


def csv_row(key, name, t):
    return [key, name, t['POBTOT'], homes(t), t['VIVPAR_DES'], share(t['VIVPAR_DES'], homes(t))]


def check_printed(state):
    assert homes(state) == PRINTED['homes'], f"state: {homes(state)} private homes, INEGI printed {PRINTED['homes']}"
    for column in ('TVIVPARHAB', 'VIVPAR_DES', 'VIVPAR_UT'):
        assert state[column] == PRINTED[column], f'state {column}: {state[column]}, INEGI printed {PRINTED[column]}'


def check(tracts, localities, municipios, state):
    # 1. The tract file's municipio and state rows are exactly ITER's.
    official = iter_rows()
    assert {c: state[c] for c in COUNTS} == official['000'], 'state row differs from ITER'
    for code, row in municipios.items():
        assert {c: row[c] for c in COUNTS} == official[code], code
    assert all(code in municipios for code in METRO), 'missing metro municipio'
    check_printed(state)  # and the state row gives the totals INEGI printed
    # 2. Interviewed + uninhabited + temporary use = TVIVPAR, in every fully published tract.
    for key, t in tracts.items():
        if all(t[c] is not None for c in COUNTS):
            assert t['TVIVPAR'] == t['VIVPAR_HAB'] + t['VIVPAR_DES'] + t['VIVPAR_UT'], key
    # 3. Where no tract hides its count, tracts sum exactly to their urban locality.
    for key, loc in localities.items():
        parts = [t['VIVPAR_DES'] for k, t in tracts.items() if k[2:9] == key]
        if None not in parts:
            assert sum(parts) == loc['VIVPAR_DES'], key


def tract_shapes(ids):
    import shapefile  # pyshp, from requirements.txt; imported here so the tests need only the standard library
    reader = shapefile.Reader(str(DATA / 'nl/mg2020/19a'), encoding='latin-1')  # .cpg says ISO 8859-1
    features = [{'type': 'Feature', 'properties': {'id': rec['CVEGEO']}, 'geometry': shp.__geo_interface__}
                for shp, rec in zip(reader.iterShapes(), reader.iterRecords()) if rec['CVEGEO'] in ids]
    assert {f['properties']['id'] for f in features} == ids, 'a census tract has no boundary'
    drawn = {rec['CVEGEO'] for rec in reader.iterRecords() if rec['CVEGEO'][2:5] in METRO}
    assert drawn == ids, 'a boundary in the metro has no census tract'
    return features


def municipio_shapes():
    import shapefile
    reader = shapefile.Reader(str(DATA / 'mg2020/00mun'), encoding='utf-8')
    return [{'type': 'Feature', 'properties': {'id': rec['CVE_MUN']}, 'geometry': shp.__geo_interface__}
            for shp, rec in zip(reader.iterShapes(), reader.iterRecords())
            if rec['CVE_ENT'] == '19' and rec['CVE_MUN'] in METRO]


def write_topology(tracts, municipios):
    """Both layers in INEGI's own conformal projection (meters), simplified with shared topology."""
    WORK.mkdir(parents=True, exist_ok=True)
    for name, features in (('tracts', tracts), ('municipios', municipios)):
        (WORK / f'{name}.json').write_text(json.dumps({'type': 'FeatureCollection', 'features': features}))
    OUT.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        'npx', '-y', 'mapshaper@0.6', '-i', str(WORK / 'tracts.json'), str(WORK / 'municipios.json'),
        'combine-files', '-simplify', f'interval={SIMPLIFY_INTERVAL_M}', 'planar', 'keep-shapes',
        '-o', str(OUT / 'empty-homes.topo.json'), 'format=topojson', 'quantization=100000',
    ], check=True, capture_output=True)


def main():
    import numpy as np
    tracts, localities, municipios, state = tract_census()
    check(tracts, localities, municipios, state)
    metro = {k: t for k, t in tracts.items() if k[2:5] in METRO}

    features = tract_shapes(set(metro))
    for f in features:
        t = metro[f['properties']['id']]
        f['properties'].update(mun=f['properties']['id'][2:5], people=t['POBTOT'],
                               homes=homes(t), empty=t['VIVPAR_DES'])
    write_topology(features, municipio_shapes())

    rates = [s for t in metro.values() if (s := share(t['VIVPAR_DES'], homes(t))) is not None]
    metro_homes = sum(homes(municipios[m]) for m in METRO)
    empty = sum(municipios[m]['VIVPAR_DES'] for m in METRO)
    urban_empty = sum(t['VIVPAR_DES'] for t in metro.values() if t['VIVPAR_DES'] is not None)
    later = [m for m in METRO if m not in NOT_IN_2020]
    later_homes = sum(homes(municipios[m]) for m in later)
    later_empty = sum(municipios[m]['VIVPAR_DES'] for m in later)
    later_people = sum(municipios[m]['POBTOT'] for m in later)
    assert later_people == PRINTED_2020_PEOPLE, f'{later_people} people in the 2020 delimitation, {PRINTED_2020_PEOPLE} printed'
    summary = {
        'source': 'INEGI, Censo de Poblacion y Vivienda 2020: principales resultados por AGEB y manzana urbana (Nuevo Leon) and ITER',
        'census_day': '2020-03-15',
        'state': {'homes': homes(state), 'empty': state['VIVPAR_DES'],
                  'share': share(state['VIVPAR_DES'], homes(state)), 'without_interview': without_interview(state)},
        'metro': {'municipios': len(METRO), 'people': sum(municipios[m]['POBTOT'] for m in METRO),
                  'homes': metro_homes, 'empty': empty, 'share': share(empty, metro_homes),
                  'without_interview': sum(without_interview(municipios[m]) for m in METRO)},
        'metro_2020': {'municipios': len(later), 'left_out': [municipios[m]['name'] for m in NOT_IN_2020],
                       'people': later_people, 'homes': later_homes, 'empty': later_empty,
                       'share': share(later_empty, later_homes)},
        'tracts': {'count': len(metro), 'empty_published': urban_empty,
                   # INEGI withheld the empty homes or the total, so the share can't be computed
                   'not_published': sum(share(t['VIVPAR_DES'], homes(t)) is None and homes(t) != 0
                                        for t in metro.values()),
                   'no_homes': sum(homes(t) == 0 for t in metro.values()),
                   'median_share': round(float(np.median(rates)), 1),
                   'domain': [round(float(v), 1) for v in np.percentile(rates, [2, 98])]},
        'municipios': sorted(({'id': m, 'name': municipios[m]['name'], 'homes': homes(municipios[m]),
                               'empty': municipios[m]['VIVPAR_DES'],
                               'share': share(municipios[m]['VIVPAR_DES'], homes(municipios[m]))}
                              for m in METRO), key=lambda r: -r['empty']),
    }
    (OUT / 'empty-homes.json').write_text(json.dumps(summary, ensure_ascii=False, indent=1))
    # utf-8-sig: the mark at the start tells a spreadsheet that the accents are UTF-8, as INEGI's own files do
    with open(OUT / 'casas-deshabitadas-ageb.csv', 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)  # blank cell = not published by INEGI, never 0
        w.writerow(['cvegeo', 'municipio', 'habitantes', 'viviendas_particulares', 'deshabitadas', 'porcentaje_deshabitadas'])
        for key in sorted(metro):
            w.writerow(csv_row(key, municipios[key[2:5]]['name'], metro[key]))

    print(f"Nuevo Leon: {summary['state']['empty']:,} of {summary['state']['homes']:,} private homes uninhabited ({summary['state']['share']}%)")
    print(f"Metro ({len(METRO)} municipios): {empty:,} of {metro_homes:,} ({summary['metro']['share']}%)")
    print(f"Urban tracts: {len(metro):,}; share not published in {summary['tracts']['not_published']}, "
          f"no private homes in {summary['tracts']['no_homes']}; color range {summary['tracts']['domain']}%")
    print(f"Topology: {(OUT / 'empty-homes.topo.json').stat().st_size / 1e6:.2f} MB")


if __name__ == '__main__':
    main()
