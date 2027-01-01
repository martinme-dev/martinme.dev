import assert from 'node:assert/strict';
import { it } from 'node:test';
import { gzipSync } from 'node:zlib';
import { pack, read, unpack, write } from './map-pack.ts';
import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import packed from './assets/cartogram/mexico.packed.json' with { type: 'json' };

// Compared as text: a failed deepEqual would print millions of lines.
const source = JSON.stringify(mexico);

it('rebuilds every border, name and count of the Mexico map exactly', () => {
	assert.ok(JSON.stringify(unpack(packed)) === source, 'Run node scripts/cartogram/pack.ts');
});

it('writes the packed copy that the page downloads', () => {
	assert.ok(JSON.stringify(pack(mexico)) === JSON.stringify(packed), 'Run node scripts/cartogram/pack.ts');
});

it('takes less than 60% of the download', () => {
	const size = (text: string) => gzipSync(text).length;
	assert.ok(size(JSON.stringify(packed)) < 0.6 * size(source));
});

it('writes whole numbers of any size in characters that JSON leaves alone', () => {
	const numbers = [...Array(400).keys()].flatMap((n) => [n, ~n, n * 997, ~(n * 997)]);
	const text = write(numbers);
	assert.equal(JSON.stringify(text), `"${text}"`);
	assert.deepEqual([...read(text, numbers.length)], numbers);
});

it('refuses numbers with a missing or an extra character', () => {
	const text = write([5, 900, -7]);
	for (const damaged of [text.slice(1), text.slice(0, -1), text + '#']) {
		assert.throws(() => read(damaged, 3), /Damaged/);
	}
});
