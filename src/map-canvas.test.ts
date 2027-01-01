import assert from 'node:assert/strict';
import { it } from 'node:test';
import { visiblePlaces } from './map-canvas.ts';

function place(indices: number[][], start: number[], end = start) {
	return { indices, box: { start, end } };
}

const frame = {
	width: 200, height: 120, from: 'start', to: 'end', t: 0,
	zoom: { x: -100, y: -100, k: 2 },
};

it('keeps a moving place even when both endpoints are outside the viewport', () => {
	const p = place([[0, ~1]], [0, 10, 10, 20], [190, 140, 200, 150]);
	for (const t of [0, 1]) assert.deepEqual(visiblePlaces([p], { ...frame, t }).places, []);
	const distant = place([[2]], [180, 150, 200, 160]);
	const halfway = visiblePlaces([p, distant], { ...frame, t: 0.5 });
	assert.deepEqual(halfway.places, [p]);
	assert.deepEqual(halfway.borders, new Set([0, 1]));
});

it('retains holes, the paint order and strokes touching the edge at any side', () => {
	const edge = [
		place([[~2]], [39, 52, 49, 72]), place([[5]], [151, 55, 160, 67]),
		place([[4]], [110, 40, 119, 49]), place([[7]], [80, 111, 103, 120]),
	];
	const inside = place([[2, ~4], [6]], [50, 50, 150, 110]);
	const outside = place([[1]], [30, 60, 47, 100]);
	const { places, borders } = visiblePlaces([outside, inside, ...edge], frame);
	assert.deepEqual(places, [inside, ...edge]);
	assert.deepEqual(borders, new Set([2, 4, 5, 6, 7]));
});

it('reuses the full map on reset and never reuses a previous selection', () => {
	const original = [place([[1]], [0, 0, 2, 2])];
	assert.deepEqual(visiblePlaces(original, frame).places, []);
	const { places, borders } = visiblePlaces(original, { ...frame, zoom: { x: 0, y: 0, k: 1 } });
	assert.equal(places, original);
	assert.equal(borders, null);
});
