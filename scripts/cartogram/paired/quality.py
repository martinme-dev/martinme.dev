"""Report the measured errors of the saved maps, with nonzero small values."""
import numpy as np
import shapely as sh

import build
import metro
from fit import POP_STEP, LAND_STEP, FLOW_STEPS
from planes import decode, percent_error, polygons
from verify import require


def settings():
    return {"method": "paired-borders", "flow_steps": FLOW_STEPS,
            "drawing_step": POP_STEP, "warning_limit_pct": build.LIMIT_PCT}


def area_statistics(areas, weights, prefix=""):
    """Absolute error in each region's share, relative to its target share."""
    errors = abs(percent_error(areas, weights))
    stats = {"median": np.median(errors), "p90": np.percentile(errors, 90),
             "max": errors.max(), "weighted": np.average(errors, weights=weights)}
    return {prefix+k+"_pct": round(float(v), 6) for k, v in stats.items()}


def country(obj, sizes, report):
    records = obj["objects"]["municipios"]["geometries"]
    pop = np.array([sizes[g["properties"]["id"]] for g in records])
    require(pop.min() > build.MIN_TARGET_FRAC*pop.sum(), "Unexpected national minimum size")
    moving = decode(obj["cartogram"])
    stats = build.metrics(obj, [a.tolist() for a in moving], sizes, warn=True)
    areas = sh.area(list(polygons(moving, records)))
    stats.update(area_statistics(areas, pop, "area_error_"))
    stats["population"] = int(pop.sum())
    require(not stats["area_warnings_pct"] and not stats["state_warnings_pct"] and
            not stats["covered_pct"] and stats["overlap_pct_of_area"] == 0, "National warnings")
    land = {"municipios": len(records), "invalid_polygons": 0,
            "max_discrete_hausdorff_m": round(report["max_discrete_hausdorff_m"], 2),
            "max_share_change_pct": round(report["max_land_share_change_vs_source_pct"], 6)}
    return {"normal": land, "cartogram": stats,
            "settings": {**settings(), "size_var": "POBTOT", "simplify_interval_m": 100,
                         "land_grid_m": LAND_STEP, "points": report["points"]}}


def city(obj, ids, info, insights):
    shapes = {}
    for name, column in metro.SHAPES.items():
        targets, raw, floor = info[name]
        weights = np.array([targets[i] for i in ids])
        arcs = [a.tolist() for a in decode(obj["shapes"][name])]
        stats, areas = metro.measure(obj, arcs, ids, targets)
        stats.update(area_statistics(areas, weights))
        stats.update(metro.target_summary(column, targets, raw, floor))
        stats["passes_gates"] = all(stats[k] <= limit for k, limit in metro.GATES.items())
        require(stats["passes_gates"] and not stats["area_warnings_pct"] and
                not stats["covered_pct"] and stats["overlap_pct"] == 0, "Urban map warnings")
        shapes[name] = stats
    return {"settings": {**settings(), "simplify_m": metro.SIMPLIFY_M, "densify_m": metro.DENSIFY_M,
                         "floor_frac": metro.FLOOR_FRAC, "land_quantization": metro.QUANTIZATION},
            "gates": metro.GATES, "shapes": shapes, "insights": insights}
