// Lightweight independent audit of the JSON shipped to the browser. No solver,
// geometry libraries, prepared source files or network needed in the deploy job.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { decodeArcs, ringsOf } from './map-geometry.ts';
import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import national from './assets/cartogram/metrics.json' with { type: 'json' };
import metro from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };
import housing from './assets/monterrey/empty-homes.topo.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/metrics.json' with { type: 'json' };

type Area = Parameters<typeof ringsOf>[0];
type Drawing = Parameters<typeof decodeArcs>[0];
const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

function shares(regions: Area[], land: Drawing, image: Drawing) {
	// Add the signed area contribution of each shared edge once in each
	// direction. Reversing a TopoJSON arc also reverses its sign.
	const twiceArea = decodeArcs(image, land).map((arc) => {
		let area = 0;
		for (let i = 2; i < arc.length; i += 2) {
			area += arc[i - 2] * arc[i + 1] - arc[i - 1] * arc[i];
		}
		return area;
	});
	const areas = regions.map((r) => Math.abs(sum(ringsOf(r).flat().map((i) =>
		i < 0 ? -twiceArea[~i] : twiceArea[i]))));
	const total = sum(areas);
	assert.ok(areas.every((n) => n > 0) && Number.isFinite(total));
	return areas.map((a) => a / total);
}

function worst(regions: Area[], actual: number[], weights: number[], limit: number) {
	const total = sum(weights);
	const errors = actual.map((v, i) => Math.abs(v * total / weights[i] - 1) * 100);
	const max = Math.max(...errors);
	const id = regions[errors.indexOf(max)].properties.id;
	assert.ok(max < limit, `${id} exceeds the ${limit}% area limit`);
	return { id, max: Number(max.toFixed(6)) };
}

it('checks every municipal share against its population, without a minimum size', () => {
	const regions = mexico.objects.municipios.geometries;
	const weights = regions.map((m) => m.properties.population);
	assert.equal(sum(weights), 126014024);
	const result = worst(regions, shares(regions, mexico, mexico.cartogram), weights, 0.05);
	assert.equal(result.max, national.cartogram.area_error_max_pct);
});

for (const view of ['people', 'empty'] as const) {
	it(`recomputes the drawing minimum and every ${view} target from the separate housing file`, () => {
		const tracts = metro.objects.tracts.geometries;
		const byId = new Map(housing.objects.tracts.geometries.map(({ properties: row }) => [row.id, row]));
		const counts = tracts.map((g) => byId.get(g.properties.id)![view]);
		const stats = city.shapes[view];
		const known = sum(counts.map((n) => n ?? 0));
		const floor = known * city.settings.floor_frac;
		assert.equal(known, stats.total);
		assert.equal(counts.filter((n) => n === null).length, stats.unknown_tracts);
		assert.equal(counts.filter((n) => n === null || n < floor).length, stats.tracts_floored);
		assert.equal(Number(floor.toFixed(5)), stats.floor_value);
		const weights = counts.map((n) => n == null || n < floor ? floor : n);
		const result = worst(tracts, shares(tracts, metro, metro.shapes[view]), weights, 0.1);
		assert.deepEqual(result, { id: stats.worst_tract, max: stats.max_pct });
	});
}
