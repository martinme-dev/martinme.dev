"""Checks shared by the two map builders. No GIS dependencies needed to test them."""
import csv
import math
import shlex


# This is the p90 budget for both maps. A good p90 still leaves individual places outside it.
LIMIT_PCT = 5


def area_warnings(ids, areas, targets):
    """Signed deviations in the finished geometry, relative to the normalized targets."""
    if not len(ids) == len(areas) == len(targets) or len(set(ids)) != len(ids):
        raise ValueError('Each area and target needs its own census ID')
    total = math.fsum(areas)
    weight = math.fsum(targets)
    if not math.isfinite(total + weight) or total <= 0 or weight <= 0:
        raise ValueError('Invalid total area or target')
    warnings = {}
    for key, area, target in zip(ids, areas, targets):
        if target <= 0 or area < 0:
            raise ValueError(f'Invalid area or target for {key}')
        error = (float(area) * weight / (float(target) * total) - 1) * 100
        if abs(error) > LIMIT_PCT + 1e-9:
            warnings[key] = round(error, 2)
    return warnings


def engine_status(log, column, args):
    """The patched solver can write a complete file after hitting the integration limit."""
    command = next((line for line in log.splitlines() if line.startswith('Command: ')), '')
    expected = ['in.geojson', 'pop.csv', '--skip_projection', '-S', '--id', 'CVEGEO', '--area', column, *args]
    if shlex.split(command)[2:] != expected:
        raise ValueError('Engine parameters differ from the log')
    if 'Writing pop_cartogram.geojson' not in log or 'Total time:' not in log:
        raise ValueError('Incomplete cartogram run')
    return 'Could not converge' not in log


def check_cache(run, payload, sizes, size_var, args):
    """Compare inputs before reusing a national run. Early runs used the census column name."""
    if (run / 'in.geojson').read_text() != payload:
        raise ValueError('Cached geometry differs from the current input')
    with (run / 'pop.csv').open(newline='') as f:
        reader = csv.reader(f)
        header = next(reader, [])
        if header not in (['CVEGEO', 'VALUE'], ['CVEGEO', size_var]):
            raise ValueError('Unexpected cached census column')
        rows = [(key, int(n)) for key, n in reader]
    if sorted(rows) != sorted(sizes.items()):
        raise ValueError('Cached targets differ from the census')
    return engine_status((run / 'engine.log').read_text(), header[1], args)
