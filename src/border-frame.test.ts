import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pair, places } from './border-example.ts';
import { borderFrame, percent } from './border-frame.ts';

test('the close-up uses the same census and shared arc in opposite directions', () => {
	assert.deepEqual(places.map(p => [p.name, p.population]), [['Guadalupe', 643143], ['Juárez', 471523]]);
	assert.ok(pair.rings[0].includes(pair.shared));
	assert.ok(pair.rings[1].includes(~pair.shared));
	const group = places[0].population + places[1].population;
	const share = 100 * places[0].population / group;
	assert.ok(borderFrame(pair, 0).shares[0] < 100 / 3);
	assert.ok(Math.abs(borderFrame(pair, 100).shares[0] - share) < 0.001);
	assert.equal(percent(share), '57.7%');
});

test('at all 101 slider positions the gold border is exactly on both shapes', () => {
	for (let step = 0; step <= 100; step++) {
		const { points, shares, shapes, edge } = borderFrame(pair, step);
		assert.equal(points.length, 10);
		assert.equal(edge, 'M' + points.flat().join(' '));
		assert.ok(shapes[0].includes(points.flat().join(' ')));
		assert.ok(shapes[1].includes(points.toReversed().flat().join(' ')));
		assert.ok(shares.every(n => n > 0 && n < 100));
		assert.equal(shares[0] + shares[1], 100);
	}
});
