import assert from 'node:assert/strict';
import { it } from 'node:test';
import { decodeLine, referenceLayers } from './maps/references.ts';
import references from './assets/monterrey-cartogram/basemap.json' with { type: 'json' };
import metro from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };

const layers = ['land', ...Object.keys(metro.shapes)];

it('keeps each road, river, terrain anchor and label paired across available layers', () => {
	assert.deepEqual(referenceLayers(references, layers), layers);
	assert.deepEqual(referenceLayers(references, ['land']), ['land']);
	assert.deepEqual(decodeLine([4, -2, 2, 6, -2, 4], 0.5), [[2, -1], [3, 2], [2, 4]]);
});

it('rejects incomplete optional layers before any are drawn', () => {
	assert.throws(() => referenceLayers(references, [...layers, 'missing']), /Missing reference layer/);
	const copy = structuredClone(references);
	copy.anchors.people.pop();
	assert.throws(() => referenceLayers(copy, layers), /anchors/);
	const point = structuredClone(references);
	point.places[0].land.pop();
	assert.throws(() => referenceLayers(point, layers), /coordinates/);
	for (const path of ['rivers', 'avenues'] as const) {
		const file = structuredClone(references);
		file[path][0].lines.people[0].splice(-2);
		assert.throws(() => referenceLayers(file, layers), /Mismatched points/);
	}
});
