import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgb } from 'd3';
import { countScale, rateScale } from './map-colors.ts';

function luminance(color: string) {
	const { r, g, b } = rgb(color);
	const [red, green, blue] = [r, g, b].map((v) => {
		const s = v / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

for (const [name, scale] of [['rates', rateScale([1, 100])], ['counts', countScale([1, 100])]] as const) {
	test(`${name} get lighter up the scale and stop at the ends`, () => {
		const light = [1, 6, 15, 25, 40, 60, 80, 100].map((v) => luminance(scale(v)));
		assert.ok(light[0] > 0.01 && light.at(-1)! > 0.75);
		assert.ok(light.slice(1).every((v, i) => v > light[i]));
		assert.equal(scale(0.5), scale(1));
		assert.equal(scale(110), scale(100));
	});
}
