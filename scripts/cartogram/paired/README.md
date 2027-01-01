# Building the maps from shared borders

There is one position per physical vertex in each view. The population of a municipio determines its share of the national map. In the city, a small drawing minimum keeps tracts with small, zero or withheld counts in the same topology. The count stays as published. All computations happen at build time. The browser only draws and interpolates.

## Run offline

From the repository root, with the project's Node version and dependencies installed, Python 3.11 or newer with NumPy 2, Shapely 2.1 and the other [map dependencies](../requirements.txt), and a local C++17 compiler called `clang++`:

```sh
py="$HOME/.cache/martinme-cartogram/venv/bin/python"
export OPENBLAS_NUM_THREADS=1 PROJ_NETWORK=OFF
"$py" -IB scripts/cartogram/paired/test_paired.py
"$py" -IBu scripts/cartogram/paired/generate.py --check
work="$(mktemp -d)"
"$py" -IBu scripts/cartogram/paired/generate.py --out "$work/maps"
```

The scripts read the checked-in census identities, indicators and city land grid. They compare them with the original local cache in `~/.cache/martinme-cartogram` (or `CACHE_DIR`). They make no downloads. To reproduce the fit you need the following inputs from the [source preparation steps](../README.md).

- The INEGI 2020 ITER CSV under `data/iter`, the urban census of Nuevo León under `data/nl/census`, and the cleaned, projected, unquantized shared borders from `build.build_topology()` and `metro.build_topology()` in `work/normal_100m.json` and `work/metro/normal.json`.
- For a full rebuild, INEGI street files under `data/nl/mg2020`, four GLO-90 tiles under `data/dem`, and `data/osm/rivers.json` as described in [basemap.py](../basemap.py). The local fit does not use the previous cartogram executable.

`--check` reopens the files under `src/assets`, including the D3 terrain mesh. It needs the census and cleaned borders but no compiler or terrain sources. A new fit writes only to a fresh folder outside the checkout and cache. Compare the two map folders with `src/assets` before replacing files. Keep `checks.json` outside the web assets. Rerun the checks after any changes. Different library or compiler versions may round differently.

## How to read the calculation

1. [fit.py](fit.py) starts the country from the cleaned 100 m map. It simplifies each shared line at 62 m and restores borders of any failed region. It samples long segments every 3 km or less, separates near-coincident junctions and rounds to 12 m. The city keeps its existing geographic grid.
2. [mesh.py](mesh.py) records each use of a point in a closed ring, including holes and islands. It differentiates the signed polygon area with respect to those points. [field.cpp](field.cpp) takes 28 steps with quadratic splines at several scales. Initially a second constraint asks squared radius to follow area, which limits needless stretch. Equal factors for all regions cancel in share calculations.
3. [corrections.py](corrections.py) separates threatened contacts and fits the remaining area differences. One grid step on a shared border can help both neighbours. [city.py](city.py) keeps the population grid fixed while making the direct transition between people and empty homes safe too.
4. [verify.py](verify.py) and [planes.py](planes.py) discard the in-memory fit, decode the export and check closed rings, arc pairing, junctions, positive area, valid coverage and relative area errors. The country preserves two existing pairs of reversed duplicate source segments. It counts each physical edge once. The check rejects new duplicates.
5. [motion.py](motion.py) checks continuous linear motion. Before a crossing, a moving vertex must reach a moving segment, or an edge must collapse. Bounding boxes exclude distant pairs. The signed triangle area and the dot product of the two endpoint directions are quadratic in time. Integer subdivision rules out contact or fails on an unresolved interval. For floating point inputs, each endpoint plane is scaled by a positive power of two, which only changes the time parameter. Broad-phase rounding expands each box conservatively. This check covers the stored grids and two modeled Float32 layouts, not every device or the appearance of strokes.
6. [anchors.py](anchors.py) fits extra control points outside the city tracts so terrain can move with the map. The two possible diagonals of a square both matter. Check GEOS and the [renderer’s D3 triangulation](terrain.mjs) separately. The visible fold estimate counts inverted triangles whose land centroids are outside the tracts, divided by total absolute triangle area in the destination. It is an estimate of terrain distortion, separate from polygon validity.

## What the numbers mean

[quality.py](quality.py) measures the absolute relative error in a place’s share of the drawing, as a percentage of its target share. On the city map the target is proportional to the greater of the published count and 0.002% of the sum of known counts. An unknown also gets this minimum on the map. It never becomes a census observation. A small error in that fit says nothing about the difference between the floor and a small actual count.

These checks are for this 2020 dataset. They cannot measure how easily someone can tap a small place, identify a neighbourhood or recognize the outline. They do not validate legal boundaries. Review both languages and the graphics on a phone before drawing conclusions about readability.
