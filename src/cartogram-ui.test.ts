import assert from 'node:assert/strict';
import { it } from 'node:test';
import { feature } from 'topojson-client';

import { areaText, findTracts, fold, placeAt, placeAtInterpolated, tooltipPosition, formatValue } from './cartogram-ui.ts';
import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import variables from './assets/monterrey-cartogram/variables.json' with { type: 'json' };
import metro from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };

it('finds places across accents, including decomposed accents', () => {
	assert.equal(fold('Juárez'), 'juarez');
	assert.equal(fold('Nuevo León'.normalize('NFD')), 'nuevo leon');
});

it('opens CSV identifiers and disambiguates short AGEB codes by municipio', () => {
	const tracts = variables.ids.map((id, i) => ({ id, code: variables.tract_code[i], municipio: variables.tract_municipio[i] }));
	const find = (q: string) => findTracts(tracts, variables.municipios, q).map((tr) => tr.id);
	assert.deepEqual(find('1900600011295'), ['1900600011295']);
	assert.deepEqual(find('1295'), ['1900600011295', '1904800011295']);
	assert.deepEqual(find('AGEB 1295, Apodaca'), ['1900600011295']);
	assert.deepEqual(find('santa catarina 1295'), ['1904800011295']);
	assert.deepEqual(find('tract 190a, Apodaca'), ['190060001190A']);
	assert.deepEqual(find('Juárez'), []);
	assert.deepEqual(find('1295 Juárez'), []);
});

it('reports size error separately from the fraction painted over, including near-total coverage', () => {
	assert.equal(areaText(undefined, {}), '');
	assert.equal(areaText(undefined, { covered: 100 }), 'Other places cover over 99% of this shape.');
	assert.equal(areaText(438.95, { covered: 86.58 }), 'This shape is 438.95% larger than intended for its population. Other places cover about 87% of this shape.');
	assert.equal(areaText(undefined, { minimum: true, covered: 6.21, es: true }),
		'Se asignó el tamaño mínimo a esta AGEB. Otras AGEB cubren cerca del 6% de esta figura.');
	assert.equal(areaText(-9, { es: true, covered: 99.99 }),
		'La figura es un 9% menor de lo previsto para su población. Otras AGEB cubren más del 99% de esta figura.');
});

it('names the quantity shaping the map and treats an assigned minimum separately', () => {
	assert.equal(areaText(-57.23, {}), 'This shape is 57.23% smaller than intended for its population.');
	assert.equal(areaText(7, { sizeBy: 'empty' }), 'This shape is 7% larger than intended for its number of empty homes.');
	assert.equal(areaText(-9, { sizeBy: 'empty', es: true }),
		'La figura es un 9% menor de lo previsto para su número de viviendas deshabitadas.');
	assert.equal(areaText(11, { sizeBy: 'empty', minimum: true }),
		'This tract was assigned the minimum size. This shape is 11% larger than that minimum.');
	assert.equal(areaText(-20, { minimum: true, es: true }),
		'Se asignó el tamaño mínimo a esta AGEB. La figura es un 20% menor que ese mínimo.');
});

it('distinguishes covered municipios from urban tracts in Spanish', () => {
	assert.equal(areaText(undefined, { covered: 12, es: true, municipio: true }),
		'Otros municipios cubren cerca del 12% de esta figura.');
});

it('uses the same precision in both languages, even for zero and non-percent units', () => {
	const years = { unit: 'years', unit_es: 'años' };
	assert.equal(formatValue(years, 9.7, true), '9.70 años');
	assert.equal(formatValue(years, 9.7, false), '9.70 years');
	assert.equal(formatValue({ unit: '%', unit_es: '%' }, 0, true), '0.00%');
});

it('keeps tooltips inside the viewport on each side and near the corners', () => {
	for (const x of [0, 75, 185, 270, 319]) for (const y of [0, 315, 568]) {
		const [left, top] = tooltipPosition(x, y, 290, 100, 320, 568);
		assert.ok(left >= 6 && left + 290 <= 314);
		assert.ok(top >= 6 && top + 100 <= 562);
	}
});

it('selects the last fill and respects holes, just like the canvas', () => {
	const square = (a: number, b: number) => new Float32Array([a, a, b, a, b, b, a, b]);
	const bottom = [square(0, 10)];
	const top = [square(1, 9), square(3, 7)];
	const pick = (v: number) => placeAt([bottom, top], v, v, () => [0, 0, 10, 10], (p) => p);
	assert.equal(pick(2), top);
	assert.equal(pick(4), bottom);
	assert.equal(pick(11), null);
});

it('selects the last visible place in a triple overlap regardless of census order', () => {
	const fills = [2, 1, 3].map((id) => ({ id, ring: new Float32Array([id, 0, id + 6, 0, id + 6, 4, id, 4]) }));
	const pick = (x: number) => placeAt(fills, x, 2, () => [0, 0, 10, 10], (p) => [p.ring])?.id;
	assert.equal(pick(4), 3);
	assert.equal(pick(2.5), 1);
	assert.equal(pick(9.5), undefined);
});

// Interior samples in the saved maps, including small and previously covered places.
function at(topo: any, name: string, shape: any, x: number, y: number) {
	const data = { ...topo, ...shape };
	const regions = (feature(data, data.objects[name]) as any).features as any[];
	const found = placeAt(regions, x, y, () => [-Infinity, -Infinity, Infinity, Infinity], (place) => {
		const g = place.geometry;
		const rings = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
		return rings.map((ring: number[][]) => new Float32Array(ring.flat()));
	});
	return found?.properties.id;
}

it('finds the same municipio by its borders, including small places in Nuevo León', () => {
	assert.equal(at(mexico, 'municipios', mexico.cartogram, -651.81537, 966.09375), '19018');
	assert.equal(at(mexico, 'municipios', mexico.cartogram, -286.10227, 1212.08594), '19040');
	assert.equal(at(mexico, 'municipios', mexico.cartogram, -318.89204, 1099.84375), '19006');
});

it('taps the visible census tract in Santa Catarina', () => {
	assert.equal(at(metro, 'tracts', {}, 2649322.54467, 1516843.31258), '1904800011469');
	assert.equal(at(metro, 'tracts', metro.shapes.people, 2680.43689, 3761.60938), '1904800011469');
	assert.equal(at(metro, 'tracts', metro.shapes.empty, 2984.20716, 3612.71875), '1904800011469');
});

it('hits the exact interpolated polygon and hole at intermediate morph positions', () => {
	const square = (x0: number, y0: number, x1: number, y1: number) =>
		new Float32Array([x0, y0, x1, y0, x1, y1, x0, y1]);
	const place = {
		a: [square(0, 0, 10, 10), square(3, 3, 7, 7)],
		b: [square(10, 0, 20, 10), square(13, 3, 17, 7)],
		boxA: [0, 0, 10, 10],
		boxB: [10, 0, 20, 10],
	};
	const pick = (x: number, y: number, t: number) => placeAtInterpolated(
		[place], x, y, t, (p) => p.boxA, (p) => p.boxB, (p) => p.a, (p) => p.b,
	);
	// At t=0.5 the square sits at [5..15, 0..10] with a hole at [8..12, 3..7].
	assert.equal(pick(2, 5, 0), place);
	assert.equal(pick(2, 5, 0.5), null);
	assert.equal(pick(6, 5, 0.5), place);
	assert.equal(pick(10, 5, 0.5), null); // inside the moving hole
	assert.equal(pick(14, 5, 0.5), place);
	assert.equal(pick(16, 5, 0.5), null);
	assert.equal(pick(18, 5, 1), place);
});
