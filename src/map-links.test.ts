import { it } from 'node:test';
import assert from 'node:assert/strict';
import { commonPlaces, companionQuery, parseCityMorph, parseCountryMorph, writeCityMorph, writeCountryMorph } from './map-links.ts';
import country from './assets/cartogram/variables.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/variables.json' with { type: 'json' };

const shared = commonPlaces(country, city);

it('moves between area codes without losing leading zeros, the measure or the land view', () => {
	assert.equal(shared.codes.length, 18);
	assert.equal(shared.measures.length, 8);
	for (const color of shared.measures) for (const code of shared.codes) {
		for (const land of [true, false]) {
			const next = companionQuery(shared, 'country', code, color, land)!;
			assert.equal(next.get('shape'), land ? 'land' : null);
			assert.equal(next.get('m'), code.slice(2));
			const back = companionQuery(shared, 'city', next.get('m'), next.get('color')!, land)!;
			assert.equal(back.get('m'), code);
			assert.equal(back.get('color'), color);
			assert.equal(back.get('view'), land ? 'normal' : null);
		}
	}
});

it('offers no false equivalence for another state, a city-only or national-only measure, or no selection', () => {
	for (const code of [null, '19', '01039', '039', '19002']) {
		assert.equal(companionQuery(shared, 'country', code, 'internet', false), null);
	}
	assert.equal(companionQuery(shared, 'city', '039', 'empty', false), null);
	assert.equal(companionQuery(shared, 'country', '19039', 'hli', false), null);
	assert.throws(() => commonPlaces({ ...country, ids: country.ids.filter((id) => id !== '19039') }, city));
});

it('preserves intermediate morph fractions and ordered shape pairs on reload and language switch', () => {
	// Country round-trips: 72%, 25%, endpoints, and invalid params
	for (const pct of [1, 25, 50, 72, 99]) {
		const p = new URLSearchParams();
		writeCountryMorph(p, pct < 50 ? 'normal' : 'cartogram', pct / 100, true);
		assert.equal(p.get('step'), String(pct));
		assert.equal(p.get('view'), null);
		const parsed = parseCountryMorph(p);
		assert.equal(parsed.t, pct / 100);
		assert.equal(parsed.view, pct < 50 ? 'normal' : 'cartogram');
	}
	const endpointLand = new URLSearchParams();
	writeCountryMorph(endpointLand, 'normal', 0, false);
	assert.equal(endpointLand.toString(), 'view=normal');
	assert.deepEqual(parseCountryMorph(endpointLand), { view: 'normal', t: null });

	const endpointPeople = new URLSearchParams();
	writeCountryMorph(endpointPeople, 'cartogram', 1, false);
	assert.equal(endpointPeople.toString(), '');
	assert.deepEqual(parseCountryMorph(new URLSearchParams('step=bad')), { view: 'cartogram', t: null });
	assert.deepEqual(parseCountryMorph(new URLSearchParams('step=150')), { view: 'cartogram', t: null });

	// City round-trips: all six ordered shape pairs at 35% and 72%
	const shapes = ['land', 'people', 'empty'] as const;
	for (const from of shapes) {
		for (const to of shapes) {
			if (from === to) continue;
			for (const pct of [35, 72]) {
				const p = new URLSearchParams();
				const target = pct < 50 ? from : to;
				writeCityMorph(p, from, to, target, pct / 100, true);
				assert.equal(p.get('from'), from);
				assert.equal(p.get('shape'), to);
				assert.equal(p.get('step'), String(pct));
				const parsed = parseCityMorph(p, shapes);
				assert.deepEqual(parsed, { from, to, t: pct / 100, targetShape: target });
			}
		}
	}
	// Button transitions drop intermediate params cleanly
	const settledEmpty = new URLSearchParams();
	writeCityMorph(settledEmpty, 'land', 'people', 'empty', 0.72, false);
	assert.equal(settledEmpty.toString(), 'shape=empty');
	assert.deepEqual(parseCityMorph(new URLSearchParams('from=land&shape=land&step=50'), shapes),
		{ from: null, to: null, t: null, targetShape: 'land' });
});
