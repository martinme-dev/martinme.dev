"""Census 2020 rates for coloring the cartogram: one catalog, true denominators, official aggregates.

Writes src/assets/cartogram/variables.json. Municipio values come from ITER municipio rows; state and
national values come from INEGI's own state and national rows (never averaged rates), and every count
must sum exactly from municipios to states to the nation, or the build fails.
"""
import csv
import glob
import json
import os
from pathlib import Path

import numpy as np

from measures import MEXICO

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(os.environ.get('CACHE_DIR', Path.home() / '.cache/martinme-cartogram'))
OUT = Path(os.environ.get('OUT_DIR', ROOT / 'src/assets/cartogram'))


def rows():
    path = glob.glob(str(CACHE / 'data/iter/**/conjunto_de_datos_iter_00CSV20.csv'), recursive=True)[0]
    mun, states, nation = {}, {}, None
    with open(path, encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            if r['LOC'] != '0000':
                continue
            if r['ENTIDAD'] == '00':
                nation = r
            elif r['MUN'] == '000':
                states[r['ENTIDAD']] = r
            else:
                mun[r['ENTIDAD'] + r['MUN']] = r
    return mun, states, nation


def required(measure, row):
    """An official total used as a benchmark has to be present."""
    result = measure.read(row)
    if result is None:
        raise ValueError(f'Missing {measure.id} for {row["ENTIDAD"]}{row["MUN"]}')
    return result


def census_tables():
    mun, states, nation = rows()
    assert len(mun) == 2469 and len(states) == 32
    counts = {column for _, m in MEXICO if m.denominator for column in (m.numerator, m.denominator)}
    for c in sorted(counts):  # municipios sum to states, states sum to the nation, exactly
        for code, s in states.items():
            assert sum(int(r[c]) for k, r in mun.items() if k[:2] == code) == int(s[c]), (c, code)
        assert sum(int(s[c]) for s in states.values()) == int(nation[c]), c

    ids = sorted(mun)
    out = {'source': 'INEGI, Censo de Poblacion y Vivienda 2020, ITER', 'ids': ids,
           'variables': [], 'municipios': {}, 'states': {code: {} for code in sorted(states)}}
    for group, measure in MEXICO:
        values = [required(measure, mun[i]) for i in ids]
        lo, hi = np.percentile(values, [2, 98])  # color range robust to a few extreme municipios
        out['variables'].append({
            **measure.metadata(group),
            'national': required(measure, nation), 'domain': [round(float(lo), 2), round(float(hi), 2)],
        })
        out['municipios'][measure.id] = values
        for code, row in states.items():
            out['states'][code][measure.id] = required(measure, row)
    return out


def main():
    out = census_tables()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'variables.json').write_text(json.dumps(out, separators=(',', ':'), ensure_ascii=False))
    for v in out['variables']:
        print(f"{v['label']:44} Mexico {v['national']:>6} {v['unit']:5} color range {v['domain']}")


if __name__ == '__main__':
    main()
