// Tests for licitaciones.ts. Run: node --test src/licitaciones.test.ts

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	availability,
	closesIn,
	dataAge,
	dateLabel,
	fold,
	isRecent,
	pick,
	readQuery,
	resultsLabel,
	shows,
	titled,
	words,
	writeQuery,
} from './licitaciones.ts';

const at = (text: string) => Date.parse(text);
const NOW = at('2026-11-26T20:00:00-06:00');

const row = (over = {}) => ({
	text: fold('SERVICIO DE LIMPIEZA DE OFICINAS IMSS NUEVO LEÓN'),
	state: 'NUEVO LEÓN',
	kind: 'SERVICIOS',
	closes: at('2026-12-04T10:00:00-06:00'),
	recent: false,
	...over,
});
const filter = (over = {}) => ({ words: [] as string[], state: '', kind: '', recent: false, ...over });
const search = (over = {}) => ({ q: '', state: '', kind: '', recent: false, ...over });

describe('fold', () => {
	it('drops accents, capitals and extra spaces', () => {
		assert.equal(fold('  Pavimentación   ASFÁLTICA '), 'pavimentacion asfaltica');
	});

	it('reads ñ as n, so a search typed without it still finds', () => {
		assert.equal(fold('DISEÑO'), 'diseno');
	});
});

describe('words', () => {
	it('splits a search into folded words', () => {
		assert.deepEqual(words('  Limpieza   OFICINAS '), ['limpieza', 'oficinas']);
	});

	it('gives no words for an empty search', () => {
		assert.deepEqual(words('   '), []);
	});
});

describe('shows', () => {
	it('shows a row when every word typed appears in it', () => {
		assert.equal(shows(row(), filter({ words: ['limpieza', 'imss'] }), NOW), true);
	});

	it('hides a row when one word is missing', () => {
		assert.equal(shows(row(), filter({ words: ['limpieza', 'pemex'] }), NOW), false);
	});

	it('finds a word by its beginning or its middle', () => {
		assert.equal(shows(row(), filter({ words: ['limpi'] }), NOW), true);
	});

	it('shows every open row when nothing is typed or chosen', () => {
		assert.equal(shows(row(), filter(), NOW), true);
	});

	it('hides a row from another state', () => {
		assert.equal(shows(row(), filter({ state: 'SONORA' }), NOW), false);
	});

	it('shows a row from the state chosen', () => {
		assert.equal(shows(row(), filter({ state: 'NUEVO LEÓN' }), NOW), true);
	});

	it('hides a row of another kind', () => {
		assert.equal(shows(row(), filter({ kind: 'OBRA PÚBLICA' }), NOW), false);
	});

	it('shows a row of the kind chosen', () => {
		assert.equal(shows(row(), filter({ kind: 'SERVICIOS' }), NOW), true);
	});

	it('hides an older row when only the new ones are asked for', () => {
		assert.equal(shows(row(), filter({ recent: true }), NOW), false);
	});

	it('shows a new row when only the new ones are asked for', () => {
		assert.equal(shows(row({ recent: true }), filter({ recent: true }), NOW), true);
	});

	it('shows a new row when nothing is asked for', () => {
		assert.equal(shows(row({ recent: true }), filter(), NOW), true);
	});

	it('hides a row that has closed by the clock it is given', () => {
		assert.equal(shows(row({ closes: NOW - 1 }), filter(), NOW), false);
	});

	it('hides a row at the very moment it closes', () => {
		assert.equal(shows(row({ closes: NOW }), filter(), NOW), false);
	});
});

describe('availability', () => {
	const rows = [
		row({ closes: NOW, recent: true }),
		row({ closes: NOW + 250, recent: true }),
		row({ kind: 'OBRA', text: 'puente' }),
		row({ state: 'SONORA', text: 'limpieza', recent: true }),
		row({ state: 'SONORA', kind: 'OBRA', text: 'puente', recent: true }),
	];

	it('the snapshot total, the visible list and the options all exclude past deadlines', () => {
		const next = availability(rows, filter(), NOW);
		assert.deepEqual(next.visible, [false, true, true, true, true]);
		assert.equal(next.total, 4);
		assert.equal(next.count, 4);
		assert.equal(next.states.get('NUEVO LEÓN'), 2);
		assert.equal(next.kinds.get('SERVICIOS'), 2);
		assert.equal(next.recent, 3);
		assert.equal(next.nextChange, NOW + 250);
		const after = availability(rows, filter(), next.nextChange);
		assert.equal(after.count, 3);
		assert.equal(after.states.get('NUEVO LEÓN'), 1);
		assert.equal(after.recent, 2);
	});

	it('predicts exactly how many results each option would display, keeping all the other choices', () => {
		for (const state of ['', 'NUEVO LEÓN', 'SONORA']) for (const kind of ['', 'OBRA', 'SERVICIOS']) {
			for (const recent of [true, false]) for (const words of [[], ['limp'], ['puente'], ['xyz']]) {
				const f = { state, kind, words, recent };
				const view = availability(rows, f, NOW);
				const size = (change: Partial<typeof f>) => rows.filter((r) => shows(r, { ...f, ...change }, NOW)).length;
				assert.equal(view.count, size({}));
				assert.equal(view.recent, size({ recent: true }));
				for (const key of ['', 'NUEVO LEÓN', 'SONORA']) assert.equal(view.states.get(key) ?? 0, size({ state: key }));
				for (const key of ['', 'OBRA', 'SERVICIOS']) assert.equal(view.kinds.get(key) ?? 0, size({ kind: key }));
			}
		}
	});

	it('refreshes at the next meeting, deadline or midnight in Mexico even when the visitor is elsewhere', () => {
		const midnight = at('2026-11-27T06:00:00Z');
		const meeting = row({ clarify: NOW + 20 });
		assert.equal(availability([meeting], filter(), NOW).nextChange, NOW + 20);
		assert.equal(availability([meeting], filter(), NOW + 20).nextChange, midnight);
		assert.equal(availability([meeting], filter(), midnight).nextChange, midnight + 86_400_000);
	});

	it('distinguishes an expired file from a search without matches', () => {
		const expired = availability(rows, filter(), at('2027-01-01'));
		assert.equal(expired.total, 0);
		assert.match(resultsLabel(expired.count, expired.total), /Ya pasaron/);
		assert.match(resultsLabel(0, 3), /filtro/);
	});
});

describe('isRecent', () => {
	const asOf = at('2026-11-26T17:40:15-06:00');

	it('is true for what was published in the two days before the date of the data', () => {
		assert.equal(isRecent(at('2026-11-24T17:40:16-06:00'), asOf), true);
	});

	it('is false for what was published two days before, to the second', () => {
		assert.equal(isRecent(at('2026-11-24T17:40:15-06:00'), asOf), false);
	});

	it('excludes anything dated after the snapshot', () => {
		assert.equal(isRecent(asOf + 1, asOf), false);
	});

	it('is true for the newest publication itself', () => {
		assert.equal(isRecent(asOf, asOf), true);
	});
});

describe('titled', () => {
	it('keeps a title that says something', () => {
		assert.deepEqual(titled('SERVICIO DE LIMPIEZA', 'LIMPIEZA DE TRES SEDES'), {
			title: 'SERVICIO DE LIMPIEZA',
			desc: 'LIMPIEZA DE TRES SEDES',
		});
	});

	it('puts the description in place of a title that is only a code', () => {
		assert.deepEqual(titled('LA-85-W87-926011996-N-2-2027', 'SERVICIO DE VIGILANCIA 2027'), {
			title: 'SERVICIO DE VIGILANCIA 2027',
			code: 'LA-85-W87-926011996-N-2-2027',
		});
	});

	it('puts the description in place of a title that is only a number', () => {
		assert.deepEqual(titled('1202600551', 'ADQUISICIÓN DE VÁLVULAS'), {
			title: 'ADQUISICIÓN DE VÁLVULAS',
			code: '1202600551',
		});
	});

	it('keeps a code as the title when there is no description', () => {
		assert.deepEqual(titled('LA-N-1-2027', undefined), { title: 'LA-N-1-2027' });
	});

	it('shows only what a description adds when it starts by repeating the title', () => {
		assert.deepEqual(titled('ADQUISICIÓN DE BOMBAS,', 'ADQUISICIÓN DE BOMBAS, Y DE TUBERÍA DE ACERO'), {
			title: 'ADQUISICIÓN DE BOMBAS,',
			desc: '… Y DE TUBERÍA DE ACERO',
		});
	});

	it('starts at a whole word when the title was cut in the middle of one', () => {
		const cut = 'SERVICIO DE REPRODUCCIONES Y FOTOCO';
		assert.deepEqual(titled(cut, 'SERVICIO DE REPRODUCCIONES Y FOTOCOPIADO DEL ÓRGANO'), {
			title: cut,
			desc: '… FOTOCOPIADO DEL ÓRGANO',
		});
	});

	it('starts at a whole number when the title was cut in the middle of one', () => {
		assert.deepEqual(titled('TUBO DE 10', 'TUBO DE 100 MM DE DIÁMETRO'), { title: 'TUBO DE 10', desc: '… 100 MM DE DIÁMETRO' });
	});

	it('shows the whole description when the title is the start of its first word', () => {
		assert.deepEqual(titled('FOTOCO', 'FOTOCOPIADO DEL ÓRGANO'), { title: 'FOTOCO', desc: '… FOTOCOPIADO DEL ÓRGANO' });
	});

	it('drops a description that adds nothing but a full stop', () => {
		assert.deepEqual(titled('SERVICIO DE LIMPIEZA', 'SERVICIO DE LIMPIEZA.'), { title: 'SERVICIO DE LIMPIEZA' });
	});

	it('keeps a description that repeats the title further in', () => {
		assert.deepEqual(titled('LIMPIEZA', 'SERVICIO DE LIMPIEZA EN TRES SEDES'), {
			title: 'LIMPIEZA',
			desc: 'SERVICIO DE LIMPIEZA EN TRES SEDES',
		});
	});

	it('keeps a short title that is a word', () => {
		assert.deepEqual(titled('GAS', 'SUMINISTRO DE GAS LP'), { title: 'GAS', desc: 'SUMINISTRO DE GAS LP' });
	});
});

describe('pick', () => {
	it('keeps a value that is one of the options', () => {
		assert.equal(pick('SONORA', ['NUEVO LEÓN', 'SONORA']), 'SONORA');
	});

	it('gives nothing for a value that is not an option', () => {
		assert.equal(pick('ATLANTIS', ['NUEVO LEÓN', 'SONORA']), '');
	});
});

describe('closesIn', () => {
	it('says today when it closes later on the same day in Mexico City', () => {
		assert.equal(closesIn(at('2026-11-26T21:15:00-06:00'), NOW), 'Cierra hoy');
	});

	it('says tomorrow by the calendar, not by 24 hours', () => {
		const lateAtNight = at('2026-11-26T23:30:00-06:00');
		assert.equal(closesIn(at('2026-11-27T08:30:00-06:00'), lateAtNight), 'Cierra mañana');
	});

	it('counts the day in Mexico City even when it is already tomorrow in UTC', () => {
		// 20:00 in Mexico City on the 26th is 02:00 UTC on the 27th.
		assert.equal(closesIn(at('2026-11-27T10:00:00-06:00'), NOW), 'Cierra mañana');
	});

	it('counts the days after that', () => {
		assert.equal(closesIn(at('2026-12-09T10:00:00-06:00'), NOW), 'Cierra en 13 días');
	});
});

describe('dateLabel', () => {
	it('gives the day, the month and the hour in Mexico City', () => {
		assert.equal(dateLabel(at('2026-11-27T08:30:00-06:00'), 2026), '27 nov, 08:30');
	});

	it('adds the year when it is not the year of the data', () => {
		assert.equal(dateLabel(at('2027-01-25T10:00:00-06:00'), 2026), '25 ene 2027, 10:00');
	});

	it('adds the year when none is given', () => {
		assert.equal(dateLabel(at('2026-11-26T17:40:15-06:00')), '26 nov 2026, 17:40');
	});

	it('keeps the day of Mexico City for an evening hour', () => {
		assert.equal(dateLabel(at('2026-12-31T23:59:00-06:00'), 2026), '31 dic, 23:59');
	});
});

describe('dataAge', () => {
	const asOf = at('2026-11-26T17:40:15-06:00');

	it('is zero on the day of the data', () => {
		assert.equal(dataAge(asOf, at('2026-11-26T23:59:00-06:00')), 0);
	});

	it('is one on the next day, even a few hours later', () => {
		assert.equal(dataAge(asOf, at('2026-11-27T00:05:00-06:00')), 1);
	});

	it('counts whole calendar days after that', () => {
		assert.equal(dataAge(asOf, at('2026-11-30T09:00:00-06:00')), 4);
	});
});

describe('resultsLabel', () => {
	it('says so when nothing matches', () => {
		assert.equal(resultsLabel(0), 'Sin resultados. Prueba con otra palabra o quita un filtro.');
	});

	it('uses the singular for one', () => {
		assert.equal(resultsLabel(1), '1 resultado');
	});

	it('uses the plural for more', () => {
		assert.equal(resultsLabel(38), '38 resultados');
	});

	it('groups thousands with a comma, as Mexico writes them', () => {
		assert.equal(resultsLabel(1134), '1,134 resultados');
	});
});

describe('the link of a search', () => {
	it('is empty when nothing is typed or chosen', () => {
		assert.equal(writeQuery(search()), '');
	});

	it('carries only what was typed or chosen', () => {
		assert.equal(writeQuery(search({ q: 'limpieza' })), '?q=limpieza');
	});

	it('trims the spaces around a search', () => {
		assert.equal(writeQuery(search({ q: '  limpieza ' })), '?q=limpieza');
	});

	it('comes back as it went, accents and spaces included', () => {
		const full = { q: 'obra pública', state: 'NUEVO LEÓN', kind: 'OBRA PÚBLICA', recent: true };
		assert.deepEqual(readQuery(writeQuery(full)), full);
	});

	it('marks a search for the new ones only', () => {
		assert.equal(writeQuery(search({ q: 'limpieza', recent: true })), '?q=limpieza&nuevas=1');
	});

	it('reads an address without a search as nothing chosen', () => {
		assert.deepEqual(readQuery(''), search());
	});

	it('ignores what it does not know', () => {
		assert.deepEqual(readQuery('?utm_source=x&q=agua&nuevas=0'), search({ q: 'agua' }));
	});
});
