// Tests for empty-homes.ts. Run: node --test src/empty-homes.test.ts

import assert from 'node:assert/strict';
import { describe as group, it } from 'node:test';

import { HATCH, NO_HOMES, color, describe, fill, shareOf, type Tract } from './empty-homes.ts';

// Tracts as the map file carries them, from INEGI's file. null is a count INEGI withholds.
const tract = (homes: number | null, empty: number | null, people: number | null = 100): Tract => ({
	id: '1901900010399',
	mun: '019',
	people,
	homes,
	empty,
});

group('the share of a tract', () => {
	it('is uninhabited over all private homes', () => {
		assert.equal(shareOf(tract(428, 68))!.toFixed(1), '15.9');
	});
	it('is a real zero when INEGI publishes zero', () => {
		assert.equal(shareOf(tract(7, 0)), 0);
	});
	it('does not exist when either count is withheld, or there are no homes', () => {
		assert.equal(shareOf(tract(60, null)), null);
		assert.equal(shareOf(tract(null, 0)), null);
		assert.equal(shareOf(tract(null, null)), null);
		assert.equal(shareOf(tract(0, 0)), null);
	});
});

group('the color of a tract', () => {
	it('is stripes when INEGI withholds a count, never the color of zero', () => {
		for (const t of [tract(60, null), tract(null, 0), tract(null, null)]) {
			assert.equal(fill(t), HATCH);
			assert.notEqual(fill(t), fill(tract(7, 0)));
		}
	});
	it('is its own faint fill where there are no homes', () => {
		assert.equal(fill(tract(0, 0)), NO_HOMES);
	});
	it('is a color for a real zero and for every share', () => {
		for (const t of [tract(7, 0), tract(428, 68), tract(100, 100)]) assert.match(fill(t), /^rgb\(/);
	});
	it('gets lighter as the share rises, and stops changing past the ends of the scale', () => {
		const light = (c: string) => c.match(/\d+/g)!.map(Number).reduce((a, b) => a + b, 0);
		const [lo, hi] = color.domain();
		assert.ok(light(color(lo)) < light(color((lo + hi) / 2)));
		assert.ok(light(color((lo + hi) / 2)) < light(color(hi)));
		assert.equal(color(0), color(lo));
		assert.equal(color(100), color(hi));
	});
});

group('the words of a tract', () => {
	it('give the count, the share to one decimal and the total', () => {
		assert.deepEqual(describe(tract(428, 68, 1162)), [
			'AGEB 0399 · localidad 0001',
			'68 deshabitadas (15.9%)',
			'428 viviendas particulares · 1,162 habitantes',
		]);
	});
	it('round a tie up, as the file to download does', () => {
		assert.equal(describe(tract(400, 197))[1], '197 deshabitadas (49.3%)');
		assert.equal(describe(tract(400, 21))[1], '21 deshabitadas (5.3%)');
		assert.equal(describe(tract(64, 4))[1], '4 deshabitadas (6.3%)');
	});
	it('say a real zero as zero', () => {
		assert.equal(describe(tract(7, 0, 34))[1], '0 deshabitadas (0.0%)');
	});
	it('never put a number where INEGI withholds one', () => {
		assert.deepEqual(describe(tract(60, null, 219)), [
			'AGEB 0399 · localidad 0001',
			'Deshabitadas: cifra reservada por el INEGI',
			'60 viviendas particulares · 219 habitantes',
		]);
		assert.deepEqual(describe(tract(null, null, 10)), [
			'AGEB 0399 · localidad 0001',
			'Deshabitadas: cifra reservada por el INEGI',
			'10 habitantes',
		]);
		assert.deepEqual(describe(tract(null, 0, 19)), [
			'AGEB 0399 · localidad 0001',
			'0 deshabitadas; el INEGI reserva el total de viviendas',
			'19 habitantes',
		]);
	});
	it('say that a tract has no homes', () => {
		assert.deepEqual(describe(tract(0, 0, 0)), ['AGEB 0399 · localidad 0001', 'Sin viviendas particulares']);
	});
});
