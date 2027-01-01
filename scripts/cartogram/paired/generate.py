"""Fit both maps offline. Reopen and check all results before publishing a local folder."""
import argparse
import json
from pathlib import Path
import shutil
import sys
import tempfile

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import anchors
import basemap
import build
import city
import quality
import variables
from fit import compile_field, prepare, encode, flow, POP_STEP, LAND_STEP
from corrections import refine, round_areas
from motion import candidates
from verify import read_inputs, require, verify


def save(path, obj, *, compact=False):
    if compact:
        body = json.dumps(obj, separators=(",", ":"), allow_nan=False)
    else:
        body = json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False)+"\n"
    path.write_text(body, encoding="utf-8")
    return json.loads(path.read_text(encoding="utf-8"))


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def national_inputs():
    print("Checking the national census and the source geometry")
    base, records, raw, pop = read_inputs(build.ROOT, build.WORK/"normal_100m.json")
    census = build.census_population()
    require(census == {g["properties"]["id"]: int(n) for g, n in zip(records, pop, strict=True)},
            "A municipal count changed")
    require(variables.census_tables() == read(build.ROOT/"src/assets/cartogram/variables.json"),
            "National indicators out of date")
    return base, records, raw, pop, census


def country(field, out):
    base, records, raw, pop, census = national_inputs()
    print("Fitting the national map")
    ref, land, index, edges, mesh = prepare(raw, records)
    x = flow(field, land, mesh, index, pop, scale=2.)
    x = refine(land, x, edges, mesh, index, pop)
    pairs = candidates(land, x, edges, pad=.055)
    x = round_areas(x, POP_STEP, pairs, mesh, index, pop)
    candidate = {**base, **encode(ref, index, mesh.stops, LAND_STEP),
                 "cartogram": encode(x, index, mesh.stops, POP_STEP)}
    out.mkdir()
    obj = save(out/"mexico.topo.json", candidate, compact=True)
    print("Checking national borders, area and motion")
    report = verify(base, records, raw, pop, obj)
    save(out/"metrics.json", quality.country(obj, census, report))
    return report


def monterrey(field, out):
    print("Fitting the three views of Monterrey")
    source = build.ROOT/"src/assets/monterrey-cartogram"
    base, records, ids, info, insights = city.read_city(source)
    weights = {name: np.array([targets[i] for i in ids]) for name, (targets, _, _) in info.items()}
    candidate = city.fit_city(field, base, records, weights)
    out.mkdir()
    obj = save(out/"monterrey.topo.json", candidate, compact=True)
    print("Checking city borders, area and all three transitions")
    report = city.check_city(base, records, ids, info, obj)
    save(out/"metrics.json", quality.city(obj, ids, info, insights))
    print("Rebuilding terrain, rivers, streets and labels")
    shutil.copyfile(source/"variables.json", out/"variables.json")
    layers = basemap.build_layers(out, anchors.adjust_anchors)
    require(set(layers["terrain_shapes"]) == {"land", *weights}, "Terrain does not fit")
    layers["d3_folds"] = anchors.renderer_folds(out)
    save(out/"basemap-metrics.json", layers)
    report["d3_folds"] = layers["d3_folds"]
    return report


def check_exports():
    """Check the repository files without fitting anything or compiling C++."""
    root = build.ROOT/"src/assets"
    country_dir, city_dir = root/"cartogram", root/"monterrey-cartogram"
    base, records, raw, pop, census = national_inputs()
    national = verify(base, records, raw, pop, base)
    require(quality.country(base, census, national) == read(country_dir/"metrics.json"),
            "Stale national measurements")
    base, records, ids, info, insights = city.read_city(city_dir)
    urban = city.check_city(base, records, ids, info, base)
    require(quality.city(base, ids, info, insights) == read(city_dir/"metrics.json"),
            "Stale city measurements")
    urban["d3_folds"] = anchors.renderer_folds(city_dir)
    layers = read(city_dir/"basemap-metrics.json")
    require(layers["passes_gates"] and layers["d3_folds"] == urban["d3_folds"],
            "Stale terrain measurements")
    return {"mexico": national, "monterrey": urban}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--out", type=Path, help="New folder outside source and cache")
    mode.add_argument("--check", action="store_true", help="Recheck the saved site")
    args = parser.parse_args()
    if args.check:
        print(json.dumps(check_exports(), indent=2, allow_nan=False))
        return
    out = args.out.resolve()
    require(not out.exists(), "Choose a fresh folder")
    for root in (build.ROOT, build.CACHE):
        require(not out.is_relative_to(root.resolve()), "Keep output separate")
    with tempfile.TemporaryDirectory(dir=out.parent) as folder:
        field = compile_field(folder)
        stage = Path(folder)/"maps"
        stage.mkdir()
        checks = {"mexico": country(field, stage/"cartogram"),
                  "monterrey": monterrey(field, stage/"monterrey-cartogram")}
        save(stage/"checks.json", checks)
        stage.rename(out)
    print(f"Checked both maps. See {out/'checks.json'}")


if __name__ == "__main__":
    main()
