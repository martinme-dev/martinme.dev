import { it } from 'node:test';
import assert from 'node:assert/strict';
import { bordersByGroup, bounds, censusIndex, decodeArcs, densityPerKm2, polygonArea, project, ringsOf, stitch, terrainPoints } from './map-geometry.ts';
import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import country from './assets/cartogram/variables.json' with { type: 'json' };
import metro from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/variables.json' with { type: 'json' };

it('joins by census ID even when the geometry arrives in another order', () => {
	const polygons = metro.objects.tracts.geometries.toReversed();
	const rows = censusIndex(city.ids, polygons);
	for (const { properties: { id } } of polygons) {
		const i = rows.get(id)!;
		assert.equal(city.tract_municipio[i], id.slice(2, 5));
		assert.equal(city.tract_code[i], id.slice(-4));
	}
	const areas = mexico.objects.municipios.geometries;
	const lookup = censusIndex(country.ids, areas);
	for (const { properties: { id } } of areas) assert.equal(country.ids[lookup.get(id)!], id);
});

it('rejects duplicate, missing and unrelated census rows before painting', () => {
	const places = ['039', '031'].map((id) => ({ properties: { id } }));
	for (const ids of [['039'], ['039', '039'], ['039', '031', '028'], ['039', '028']]) {
		assert.throws(() => censusIndex(ids, places));
	}
	assert.throws(() => censusIndex(['031', '039'], [places[0], places[0]]));
});

it('classifies reversed edges, islands and holes by who shares a border', () => {
	const p = [
		{ type: 'Polygon', arcs: [[0, 1], [2]], properties: { id: '101' } },
		{ type: 'MultiPolygon', arcs: [[[~1, 3]], [[4]]], properties: { id: '102' } },
		{ type: 'Polygon', arcs: [[~2]], properties: { id: '201' } },
	];
	const group = (g: typeof p[number]) => g.properties.id[0];
	assert.deepEqual(bordersByGroup(p, group), { interior: [1], boundary: [2], outline: [0, 3, 4] });
	assert.throws(() => bordersByGroup([...p, { ...p[2] }], group));
});

it('every referenced arc in the two maps belongs to a single class', () => {
	const national = bordersByGroup(mexico.objects.municipios.geometries, (g) => g.properties.state);
	const urban = bordersByGroup(metro.objects.tracts.geometries, (g) => g.properties.id.slice(0, 5));
	for (const [borders, exterior, shared] of [[national, 414, 7352], [urban, 1217, 5046]] as const) {
		assert.equal(borders.outline.length, exterior);
		assert.equal(borders.interior.length + borders.boundary.length, shared);
		assert.equal(new Set(Object.values(borders).flat()).size, exterior + shared);
	}
});

it('rejects a broken pairing before drawing a cartogram with the wrong borders', () => {
	const land = {
		transform: { scale: [1, 1], translate: [0, 0] },
		arcs: [[[1, 1], [1, 0], [0, 1]]],
	};
	assert.throws(() => decodeArcs({ ...land, arcs: [] }, land), /border count/);
	assert.throws(() => decodeArcs({ ...land, arcs: [land.arcs[0].slice(1)] }, land), /point count/);
	assert.throws(() => decodeArcs({ ...land, arcs: [[]] }), /point count/);
	assert.throws(() => decodeArcs({ ...land, transform: { scale: [1, NaN], translate: [0, 0] } }), /transform/);
	assert.throws(() => decodeArcs({ ...land, arcs: [[[0, 0], [2]]] }), /Invalid point/);
	assert.equal(decodeArcs(mexico.cartogram, mexico).length, mexico.arcs.length);
	for (const shape of Object.values(metro.shapes)) {
		assert.equal(decodeArcs(shape, metro).length, metro.arcs.length);
	}
});

it('resets delta decoding at each arc, then bounds all projected rings', () => {
	const arcs = decodeArcs({
		transform: { scale: [2, 0.5], translate: [-1, 2] },
		arcs: [[[3, 4], [-1, 6]], [[-1, -2], [5, 0]]],
	});
	assert.deepEqual(arcs.map((a) => [...a]), [[5, 4, 3, 7], [-3, 1, 7, 1]]);
	assert.deepEqual(bounds(arcs), [-3, 1, 7, 7]);
	const mesh = terrainPoints(arcs, [9, 4], 0.5);
	assert.deepEqual([...mesh], [5, 4, 3, 7, -3, 1, 7, 1, 4.5, 2]);
	const rings = [project(([x, y]) => [x, -y], [[5, 4], [3, 7], [-3, 1], [7, 1]])];
	assert.deepEqual(bounds(rings), [-3, -7, 7, -1]);
});

it('joins a reversed shared border at one endpoint without changing either line', () => {
	const arcs = [new Float32Array([1, 1, 4, 1]), new Float32Array([1, 1, 1, 2, 4, 3, 4, 1])];
	assert.deepEqual([...stitch(arcs, [0, ~1], Float32Array)], [1, 1, 4, 1, 4, 3, 1, 2, 1, 1]);
	assert.deepEqual([...stitch(arcs, [1, ~0], Float32Array)], [1, 1, 1, 2, 4, 3, 4, 1, 1, 1]);
	assert.throws(() => stitch(arcs, [0, 1], Float32Array), /Disconnected/);
	assert.throws(() => stitch(arcs, [1], Float32Array), /Open border/);
	assert.throws(() => stitch(arcs, [0], Float32Array), /Too few/);
});

it('computes people per square kilometre and rejects zero or non-finite inputs', () => {
	assert.equal(densityPerKm2(1000, 1e6), 1000);
	assert.equal(densityPerKm2(500, 500_000), 1000);
	assert.equal(densityPerKm2(0, 1e6), null);
	assert.equal(densityPerKm2(100, 0), null);
	assert.equal(densityPerKm2(Number.NaN, 1e6), null);
	assert.equal(densityPerKm2(100, -1000), null);

	const land = decodeArcs(mexico);
	let maxDensity = 0;
	for (const g of mexico.objects.municipios.geometries) {
		const area = polygonArea(ringsOf(g).map((ids) => stitch(land, ids, Float64Array)));
		const d = densityPerKm2(g.properties.population, area);
		assert.ok(d !== null && d > 0, `expected positive density for ${g.properties.id}`);
		if (d > maxDensity) maxDensity = d;
	}
	assert.ok(maxDensity > 15_000, 'densest urban alcaldía exceeds 15,000 people/km²');
});
