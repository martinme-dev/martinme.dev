// Tests for empty-homes.ts. Run: node --test src/empty-homes.test.ts

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe as group, it } from 'node:test';

import { HATCH, NO_HOMES, color, describe, fill, homesReadout, housingTable, indexTracts, municipioCSV, rankMunicipios, shareOf, type Tract } from './empty-homes.ts';
import summary from './assets/monterrey/empty-homes.json' with { type: 'json' };
import topo from './assets/monterrey/empty-homes.topo.json' with { type: 'json' };

// Tracts as the map file carries them, from INEGI's file. null is a count INEGI withholds.
const tract = (homes: number | null, empty: number | null, people: number | null = 100): Tract => ({
	id: '1901900010399',
	mun: '019',
	people,
	homes,
	empty,
});

group('the two questions in the municipio table', () => {
	it('distinguishes the largest count from the largest fraction of all private homes', () => {
		const most = rankMunicipios(summary.municipios, 'count')[0];
		const highest = rankMunicipios(summary.municipios, 'share')[0];
		assert.deepEqual([most.name, most.empty, most.homes], ['Juárez', 37097, 181447]);
		assert.deepEqual([highest.name, highest.empty, highest.homes], ['Ciénega de Flores', 8862, 31004]);
		assert.equal(shareOf(most)!.toFixed(1), '20.4');
		assert.equal(shareOf(highest)!.toFixed(1), '28.6');
	});

	it('orders identical display percentages by exact fraction, then census code, without mutating the file', () => {
		const rows = [
			{ id: '002', homes: 2000, empty: 400 },
			{ id: '003', homes: 10000, empty: 2001 },
			{ id: '001', homes: 1000, empty: 200 },
		];
		assert.deepEqual(rankMunicipios(rows, 'share').map((m) => m.id), ['003', '001', '002']);
		assert.equal(rows[0].id, '002');
		assert.throws(() => rankMunicipios([{ id: '000', homes: 0, empty: 0 }], 'share'));
	});
});

group('municipio census totals, separate from the urban download', () => {
	it('uses the complete census boundary and ranks regardless of the input order', () => {
		const result = housingTable({ ...summary, municipios: summary.municipios.toReversed() });
		assert.deepEqual(result.map((r) => r.id), summary.municipios.map((m) => m.id));
		assert.equal(result[10].shareRank, 0);
		assert.equal(result[0].shareRank, 5);
		assert.equal(result.reduce((n, m) => n + m.empty, 0) - summary.tracts.empty_published, 12369);
	});

	it('rejects duplicates, bad IDs, stale percentages, invalid numbers and incomplete totals', () => {
		for (const defect of [{ id: '006' }, { id: '31' }, { share: 20.5 }, { share: 20.401 }, { homes: NaN },
			{ empty: 0.5 }, { empty: 0, share: 0 }, { homes: 0 }, { empty: Infinity }]) {
			const municipios = [{ ...summary.municipios[0], ...defect }, ...summary.municipios.slice(1)];
			assert.throws(() => housingTable({ ...summary, municipios }));
		}
		assert.throws(() => housingTable({ ...summary, municipios: summary.municipios.slice(1) }));
	});

	it('exports exact counts, a five-digit INEGI code, UTF-8 and percentages rounded once', () => {
		const [header, juarez, ...rest] = municipioCSV(summary).trimEnd().split('\r\n');
		assert.ok(header.startsWith('\uFEFFcvegeo,municipio,'));
		assert.equal(juarez, '19031,Juárez,181447,37097,20.4');
		assert.ok(rest.includes('19026,Guadalupe,207135,20774,10.0'));
		assert.equal(rest.length, 17);
	});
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

group('the Monterrey cartogram and the table', () => {
	it('round once, from counts, including Juárez and AGEB 1295 in Apodaca', () => {
		assert.equal(homesReadout(37097, 181447, 'es'), '20.4% (37,097 de 181,447)');
		assert.equal(homesReadout(63, 737, 'en'), '8.5% (63 of 737)');
		assert.equal(homesReadout(197, 400, 'es'), '49.3% (197 de 400)');
	});
	it('distinguish withheld counts, no homes and a measured zero', () => {
		assert.equal(homesReadout(null, 20, 'es'), 'cifra reservada por el INEGI');
		assert.equal(homesReadout(0, null, 'en'), '0 empty, total withheld');
		assert.equal(homesReadout(0, 0, 'es'), 'sin viviendas particulares');
		assert.equal(homesReadout(0, 7, 'en'), '0.0% (0 of 7)');
	});
	it('agree for every published share in the CSV and the municipio table', () => {
		const csv = readFileSync(new URL('./assets/monterrey/casas-deshabitadas-ageb.csv', import.meta.url), 'utf8');
		const rows = csv.trim().split(/\r?\n/).slice(1).map((r) => r.split(','));
		const byId = new Map(rows.map((row) => [row[0], row.at(-1)]));
		assert.equal(byId.size, topo.objects.tracts.geometries.length);
		for (const { properties: p } of topo.objects.tracts.geometries) {
			const value = homesReadout(p.empty, p.homes, 'es');
			const share = byId.get(p.id);
			assert.equal(value.match(/^[\d.]+(?=%)/)?.[0] ?? '', share, p.id);
		}
		for (const m of summary.municipios) {
			assert.ok(homesReadout(m.empty, m.homes, 'en').startsWith(m.share.toFixed(1) + '%'), m.name);
		}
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

group('reaching a tract without a pointer', () => {
	const features = topo.objects.tracts.geometries;
	it('addresses both tracts numbered 1295 by their full code after reordering', () => {
		const index = indexTracts(features.toReversed());
		assert.equal(index.size, 2185);
		assert.equal(index.get('1900600011295')?.properties.empty, 63);
		assert.equal(index.get('1904800011295')?.properties.empty, 23);
	});
	it('stops on missing, duplicate, cross-municipio or impossible records', () => {
		const p = features[0].properties;
		assert.throws(() => indexTracts(features.slice(1)));
		for (const bad of [features[1].properties, { ...p, mun: '039' }, { ...p, id: '0021' },
			{ ...p, empty: -1 }, { ...p, homes: 0 }, { ...p, homes: undefined }]) {
			assert.throws(() => indexTracts([{ properties: bad as Tract }, ...features.slice(1)]));
		}
	});
	it('keeps withheld values, no homes and measured zeros distinct in English', () => {
		assert.match(describe(tract(10, null), 'en').join(' '), /withheld by INEGI/);
		assert.match(describe(tract(null, 0), 'en').join(' '), /total withheld/);
		assert.match(describe(tract(0, 0), 'en').join(' '), /No private homes/);
		assert.match(describe(tract(10, 0), 'en').join(' '), /0 empty \(0.0%\)/);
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
