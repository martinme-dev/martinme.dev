import assert from 'node:assert/strict';
import { it } from 'node:test';
import { zoomIdentity } from 'd3';
import { bounds, decodeArcs, polygonArea, ringsOf } from './map-geometry.ts';
import { fitPlane } from './map-plane.ts';
import { focusScale, focusTransform, interpolateBoxes, interpolateSelection, motionFrame, nextSegment, zoomLimits } from './map-zoom.ts';
import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };

it('fits an ordinary selection without sacrificing context or zooming out past the map', () => {
	const scale = (dx: number, dy: number) => focusScale([1, 2, 1 + dx, 2 + dy], 400, 300, zoomLimits.country);
	assert.equal(scale(0, 0), zoomLimits.country.max);
	assert.equal(scale(1, 0.5), 24);
	assert.equal(scale(0.5, 1), 24);
	assert.equal(scale(4, 3), zoomLimits.country.usual);
	assert.equal(scale(60, 30), 4);
	assert.equal(scale(40, 90), 2);
	assert.equal(scale(400, 300), 1);
});

it('subtracts holes and adds disjoint islands before fitting a thin place', () => {
	const outer = new Float32Array([0, 0, 10, 0, 10, 10, 0, 10]);
	const hole = new Float32Array([1, 1, 1, 9, 9, 9, 9, 1]);
	const island = new Float32Array([20, 0, 22, 0, 22, 2, 20, 2]);
	assert.equal(polygonArea([outer, hole, island]), 40);
	assert.equal(focusScale([1, 1, 5, 2], 400, 300, zoomLimits.country, 0.25), 48);
	assert.ok(Math.abs(focusScale([1, 1, 11, 2], 400, 300, zoomLimits.country, 0.25) - 24) < 1e-9);
});

it('tracks the screen position even when camera scales differ by a factor of 96', () => {
	const start = zoomIdentity.translate(-1800, -930).scale(96);
	const end = zoomIdentity;
	const a: [number, number] = [20, 12];
	const b: [number, number] = [300, 18];
	for (let step = 0; step <= 100; step++) {
		const progress = step / 100;
		const { transform, fraction } = motionFrame(start, end, progress);
		const mid = transform.apply([a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction]);
		for (const i of [0, 1]) {
			const expected = start.apply(a)[i] * (1 - progress) + end.apply(b)[i] * progress;
			assert.ok(Math.abs(mid[i] - expected) < 1e-9);
		}
	}
});

it('reverses an interrupted change or takes the shorter route through a checked endpoint', () => {
	const next = (t: number, name: string) => nextSegment('land', 'people', t, name);
	assert.deepEqual(next(0, 'empty'), { from: 'land', to: 'empty', t: 0 });
	assert.deepEqual(next(0.25, 'land'), { from: 'people', to: 'land', t: 0.75 });
	assert.deepEqual(next(0.25, 'empty'), next(0.25, 'land'));
	assert.deepEqual(next(0.75, 'empty'), { from: 'land', to: 'people', t: 0.75 });
	assert.deepEqual(next(1, 'empty'), { from: 'people', to: 'empty', t: 0 });
});

// Measure the full outline plus the colored area after a search. The same shape
// may still be too small to tap on the initial, zoomed-out map.
for (const [scope, places, shapes] of [
	['country', mexico.objects.municipios.geometries, { land: mexico, people: mexico.cartogram }],
	['city', city.objects.tracts.geometries, { land: city, ...city.shapes }],
] as const) {
	for (const [name, shape] of Object.entries(shapes)) {
		it(`can locate every ${scope} outline by search in the ${name} view on a phone`, () => {
			const arcs = decodeArcs(shape);
			for (const width of [293, 363]) {
				const height = scope === 'city' ? width : Math.round(width * 0.85);
				const plane = fitPlane(arcs, width, height);
				let small = 0;
				for (const place of places) {
					const rings = ringsOf(place).map(plane.ring);
					const box = bounds(rings);
					const area = polygonArea(rings);
					const k = focusScale(box, width, height, zoomLimits[scope], area);
					assert.ok(area > 0 && k >= focusScale(box, width, height, zoomLimits[scope]));
					if (area * k * k < 100) small++;
					const [x0, y0, x1, y1] = box;
					assert(k >= 1 && k <= zoomLimits[scope].max);
					assert(k * Math.max(x1 - x0, y1 - y0) >= 16, place.properties.id);
				}
				assert.ok(small <= 3, `${small} selections below 100 square pixels on a ${width}px canvas`);
			}
		});
	}
}

function clampTransform(t: ReturnType<typeof focusTransform>, w: number, h: number) {
	const x = Math.min(0, Math.max(w * (1 - t.k), t.x));
	const y = Math.min(0, Math.max(h * (1 - t.k), t.y));
	return zoomIdentity.translate(x, y).scale(t.k);
}

it('keeps Monterrey 19039 and Santa Catarina AGEB 1469 completely inside the canvas across manual slider values', () => {
	const fracs = [0, 0.25, 0.37, 0.5, 0.72, 1];
	const mtyGeom = mexico.objects.municipios.geometries.find((g) => g.properties.id === '19039')!;
	const mtyIdx = ringsOf(mtyGeom);
	const landA = decodeArcs(mexico), peopleA = decodeArcs(mexico.cartogram, mexico);
	for (const width of [293, 363, 900]) {
		const height = width < 600 ? Math.round(width * 0.85) : Math.round(width * 0.64);
		const a = fitPlane(landA, width, height), b = fitPlane(peopleA, width, height);
		const ringsA = mtyIdx.map(a.ring), ringsB = mtyIdx.map(b.ring);
		for (const t of fracs) {
			const sel = interpolateSelection(ringsA, ringsB, t);
			const tr = clampTransform(focusTransform(sel, width, height, zoomLimits.country), width, height);
			for (const ring of sel.rings!) {
				for (let i = 0; i < ring.length; i += 2) {
					const [sx, sy] = tr.apply([ring[i], ring[i + 1]]);
					assert.ok(sx >= -0.5 && sx <= width + 0.5 && sy >= -0.5 && sy <= height + 0.5,
						`19039 out of canvas at t=${t} (${width}x${height}): [${sx}, ${sy}]`);
				}
			}
		}
	}

	const scGeom = city.objects.tracts.geometries.find((g) => g.properties.id === '1904800011469')!;
	const scIdx = ringsOf(scGeom);
	const cityArcs = {
		land: decodeArcs(city),
		people: decodeArcs(city.shapes.people, city),
		empty: decodeArcs(city.shapes.empty, city),
	};
	for (const width of [293, 363]) {
		const height = width;
		const planes = {
			land: fitPlane(cityArcs.land, width, height),
			people: fitPlane(cityArcs.people, width, height),
			empty: fitPlane(cityArcs.empty, width, height),
		};
		for (const [f, to] of [['land', 'people'], ['land', 'empty'], ['people', 'empty']] as const) {
			const ringsA = scIdx.map(planes[f].ring), ringsB = scIdx.map(planes[to].ring);
			for (const t of fracs) {
				const sel = interpolateSelection(ringsA, ringsB, t);
				const tr = clampTransform(focusTransform(sel, width, height, zoomLimits.city), width, height);
				for (const ring of sel.rings!) {
					for (let i = 0; i < ring.length; i += 2) {
						const [sx, sy] = tr.apply([ring[i], ring[i + 1]]);
						assert.ok(sx >= -0.5 && sx <= width + 0.5 && sy >= -0.5 && sy <= height + 0.5,
							`1904800011469 out of canvas at ${f}->${to} t=${t} (${width}x${height}): [${sx}, ${sy}]`);
					}
				}
			}
		}
	}

	assert.deepEqual(interpolateBoxes([[0, 10, 20, 30], [5, 5, 15, 25]], [[10, 0, 30, 20], [15, 15, 25, 35]], 0.5), [5, 5, 25, 30]);
});
