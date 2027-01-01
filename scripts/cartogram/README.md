# Mexico cartogram pipeline

**Current maps.** Start with [the paired border calculation](paired/README.md). It checks both maps against local census files and builds into a new folder. The national and city cartograms share a solver. The housing page uses geographic borders and its own two tables.

**What the page downloads.** `mexico.packed.json` holds the same numbers as `mexico.topo.json` in about half the download. [`src/map-pack.ts`](../../src/map-pack.ts) writes and rebuilds it. After the source changes, run `node scripts/cartogram/pack.ts`. `npm test` fails until the two agree.

## Source preparation and earlier engine

The commands below document the earlier builds, including the original sources. Running the legacy scripts directly can replace the paired maps with different coordinates. Use a separate checkout for preparing inputs. The paired build needs the two cleaned land files, not the old cartogram executable.

```bash
python3 -m venv ~/.cache/martinme-cartogram/venv
~/.cache/martinme-cartogram/venv/bin/pip install -r scripts/cartogram/requirements.txt
scripts/cartogram/setup_engine.sh                                # one-time C++ build
~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/fetch.py
~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/build.py      # population map
~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/variables.py  # color-by rates
SIZE_VAR=P3YM_HLI ~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/build.py  # a size-by map
~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/empty_homes.py  # Monterrey empty-homes map
```

## Sources

- **Boundaries:** INEGI, *Marco Geoestadistico. Censo de Poblacion y Vivienda 2020*, layer `00mun` (2,469 municipios). Using the census-year boundaries means every municipio matches its census count exactly. `fetch.py` reads the 3.1 GB national package in place with HTTP Range requests and downloads only the municipal layer (~40 MB).
- **Population:** INEGI, *Censo 2020, ITER*, municipal totals (`POBTOT`, `LOC = 0000`). Total: 126,014,024.
- **State names** (`src/assets/cartogram/states.json`). The v2 map's HDI and 2024 winning party per state had no recorded source, so they now live in `legacy/state_attributes_unsourced.json` and are not shown on the site.

## Earlier method

1. **Topology** (mapshaper): project to Albers equal-area (INEGI's own parallels, 17.5° and 29.5°), `-clean` the source slivers, and simplify each shared border once. Neighbours share border points. A deformation can still fold a border and introduce overlap.
2. **Densify** long straight edges, so borders can bend smoothly when the map deforms.
3. **Cartogram** (cartogram-cpp, Gastner, Seguy & More 2018): runs on exactly these points (`-S`, `--skip_projection`), so every point keeps a twin in the normal map. That one-to-one match is what makes the morph possible.
4. **One file, two coordinate sets:** standard TopoJSON plus a `cartogram` member with its own arcs and transform.
5. **Checks:** total population, municipio count, area error per municipio, invalid polygons, and overlap, written to `metrics.json`. The cartogram page reads its numbers from there.

The solver can finish writing a file after reporting that it ran out of iterations. The published population run reached that limit. Its measured errors still met the aggregate thresholds below. We keep the convergence flag separate. With `REUSE_ENGINE=1`, the national builder also checks the input geometry, census targets and recorded engine arguments before using a previous run.

Both maps flag places whose measured area differs from its target by more than 5%, the same tolerance used for the 90th percentile. Values under `area_warnings_pct` are signed percentages, measured after decoding and repairing the exported polygons. The test uses unrounded values. A negative number means too little area. State warnings sum the areas of the corresponding municipios. A separate field, `covered_pct`, records the share covered by later fills where it exceeds 5%, taking the union of overlaps in canvas paint order. It estimates coverage before strokes, selection highlights or pixel rounding. Monterrey uses its minimum-adjusted targets. The minimum adds weight to small tracts so they stay visible. It leaves the census counts unchanged.

## Variables

The two maps share one definition per measure in `measures.py`, including its INEGI columns, unit and labels in both languages. Each map chooses an order and groups. A missing denominator means INEGI supplies an average. A withheld cell or a zero divisor yields no percentage.

`variables.py` uses official municipio, state and national totals for Mexico. The build checks that the counts sum exactly at each level. It never averages local rates. `metro.py` reads tracts and whole municipios from the Nuevo León file. To change a shared definition, regenerate both exports and run `python3 -m unittest discover -s scripts/cartogram`. The tests compare every shared municipal rate by census ID. They also check that both files carry the current definitions.

**Size by counts, color by rates.** Area can only mean "how many," so only counts get their own cartogram (`SIZE_VAR`), and only when they are distinct: at least 25% of the population map must double or halve. Indigenous-language speakers (87%), homes without any communication technology (74%), homes without electricity (66%), illiterate people (57%), and Afro-Mexican people (29%) qualify; people 65+ (5%) and without health coverage (4%) stay color-only. A size-by map ships only if it meets thresholds set before seeing results: median area error ≤ 2%, 90th percentile ≤ 5%, count-weighted ≤ 3%, overlap ≤ 0.5%, self-crossing area ≤ 0.1%.

## Earlier Monterrey fit

```bash
~/.cache/martinme-cartogram/venv/bin/python scripts/cartogram/metro.py    # tracts: land, people, empty homes
~/.cache/martinme-cartogram/venv/bin/python -I scripts/cartogram/basemap.py  # terrain, rivers, avenues, names
```

`metro.py` builds the metro's 2,185 urban tracts (INEGI layer `19a` and the census by tract and block) into `src/assets/monterrey-cartogram/`. `basemap.py` adds the city references and carries them into every shape through the tracts' own vertices: INEGI's arteries (layer `19e`), OpenStreetMap's rivers (INEGI's miss most of the Santa Catarina inside the city), Wikidata's peaks and landmarks, and Copernicus DEM GLO-90 terrain. Its gates (vertex accuracy, folds where terrain shows, places where they belong) are in its docstring; terrain appears only in shapes whose warp passes them.

## Monterrey empty homes

`empty_homes.py` writes `src/assets/monterrey/` for the page `/monterrey/casas-deshabitadas`: the share of private homes that the 2020 census found uninhabited, in each of the 2,185 urban tracts (AGEB) of the metro area's 18 municipios. It is a plain map in INEGI's own projection, not a cartogram, so it needs no engine.

- **The share is over all private homes,** as INEGI prints it: 2,037,261 in Nuevo Leon. The open data's own total, `TVIVPAR`, leaves out the inhabited homes where the census got no interview (109,838 in the state), so the script adds them back: `TVIVPAR + TVIVPARHAB - VIVPAR_HAB`. Dividing by `TVIVPAR` alone overstates every share, and by far the most where few people answered.
- **The 18 municipios** are the delimitation that SEDATU, CONAPO and INEGI based on the Encuesta Intercensal 2015, the one INEGI's census results use. *Metropolis de Mexico 2020* took Abasolo and Hidalgo out of it; the script writes that zone's totals too.
- **Nothing is guessed.** Tract values are INEGI's AGEB totals, never sums of blocks; where INEGI withholds a count, the map says "not published", never 0.
- **The build fails unless** the file's municipio and state rows equal ITER exactly, the state row gives the totals INEGI printed, the parts add up to `TVIVPAR` in every fully published tract, the uninhabited homes of the tracts sum exactly to their locality wherever none is withheld, every tract has a boundary and every boundary a tract, and the 16 municipios of the 2020 delimitation hold the 5,322,117 people it prints. A cell that is neither a count nor `*` stops it too.
- **One rounding.** A share is rounded to one decimal with ties up, in the script and in the page, so the file to download and the map never differ by a tenth.
- **Tests,** with nothing but the repository: `python3 scripts/cartogram/test_empty_homes.py` checks the three shipped files against each other, against INEGI's printed totals and against eight tracts copied from INEGI's file, and the script's arithmetic on those tracts. `node --test src/empty-homes.test.ts` checks the page's colors and words.

## Engine notes

`setup_engine.sh` applies three local changes to cartogram-cpp (AGPL-3.0, used offline only):

- **Minimum target area:** the engine floors target areas at 0.01% of the total, which would inflate 1,184 of 2,469 municipios (11% of the map instead of their true 4.67%). The patch lowers the floor to 1e-7 (~13 people), below the smallest municipio (81 people).
- **Integration rounds:** raised from 100 to 400. At municipio level the engine hit the cap while still converging (each round cut the worst error by about a third).
- **Compiler:** Conan 2.16 predates Apple Clang 21, so the script registers that version.

The default grid cap (2,048) cannot resolve Mexico's density range (some municipios hold thousands of times more people per km² than others), so `build.py` runs with `-N 8192`.
