// Tests for sat-listas.ts. Run: node --test src/sat-listas.test.ts
// Every RFC here is made up.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	MAX,
	STALE_AFTER,
	ageInDays,
	check,
	dateText,
	decodeFile,
	listDate,
	readRfcs,
	stageText,
	standing,
	summary,
} from './sat-listas.ts';

describe('readRfcs', () => {
	it('finds RFC however they are separated, in order, once each', () => {
		const text = 'EMP010101AB1\nPRU850505CD2, FIC991231EF3;EMP010101AB1\t"AAA010101AA1"';
		assert.deepEqual(readRfcs(text).rfcs, ['EMP010101AB1', 'PRU850505CD2', 'FIC991231EF3', 'AAA010101AA1']);
	});

	it('reads lowercase, hyphens and dots, Ñ and &', () => {
		assert.deepEqual(readRfcs('emp010101ab1 PRU-850505-CD2 ñañ010101aa1 A&B010101AA2 FIC.991231.EF3').rfcs, [
			'EMP010101AB1',
			'PRU850505CD2',
			'ÑAÑ010101AA1',
			'A&B010101AA2',
			'FIC991231EF3',
		]);
	});

	it('reads an Ñ written as N and a combining tilde', () => {
		assert.deepEqual(readRfcs('ÑAÑ010101AA1').rfcs, ['ÑAÑ010101AA1']);
	});

	it('finds the RFC in a spreadsheet saved as CSV, and leaves the rest', () => {
		const csv = 'RFC,Proveedor,Monto,Fecha\r\nEMP010101AB1,"Empresa Ficticia, S.A.",1234.56,15/03/2024\r\n';
		const read = readRfcs(csv);
		assert.deepEqual(read.rfcs, ['EMP010101AB1']);
		assert.deepEqual(read.doubtful, []);
	});

	it('points out what looks like an RFC with a typo, or one without its last three characters', () => {
		const read = readRfcs('EMP01010AB1 PRU850505CD2 FIC9912310EF3 ABC010101 ABCD1234');
		assert.deepEqual(read.rfcs, ['PRU850505CD2']);
		assert.deepEqual(read.doubtful, ['EMP01010AB1', 'FIC9912310EF3', 'ABC010101']);
	});

	it(`checks at most ${MAX} and counts the rest`, () => {
		const many = Array.from({ length: 53 }, (_, n) => `AAA0101${String(n).padStart(2, '0')}AA1`);
		const read = readRfcs(many.join('\n'));
		assert.equal(read.rfcs.length, 50);
		assert.equal(read.rfcs[49], 'AAA010149AA1');
		assert.equal(read.extra, 3);
	});

	it('counts a repeated RFC once against the limit', () => {
		const read = readRfcs(Array(60).fill('EMP010101AB1').join(' '));
		assert.deepEqual([read.rfcs, read.extra], [['EMP010101AB1'], 0]);
	});

	it('finds nothing in text without RFC', () => {
		assert.deepEqual(readRfcs('hola, ¿qué tal? 12345678'), { rfcs: [], extra: 0, doubtful: [] });
	});
});

describe('decodeFile', () => {
	const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

	it('reads a CSV that Excel saved in Windows-1252, so an Ñ stays an Ñ', () => {
		const bytes = Uint8Array.from([0xd1, ...ascii('ECA800101AB1\r\n')]);
		assert.deepEqual(readRfcs(decodeFile(bytes)).rfcs, ['ÑECA800101AB1']);
	});

	it('reads UTF-8, with or without the mark Excel puts at the start', () => {
		const utf8 = new TextEncoder().encode('ÑAÑ010101AA1\n');
		assert.deepEqual(readRfcs(decodeFile(utf8)).rfcs, ['ÑAÑ010101AA1']);
		assert.deepEqual(readRfcs(decodeFile(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]))).rfcs, ['ÑAÑ010101AA1']);
	});
});

describe('check', () => {
	const index = { PRU850505CD2: [['69-B', 'Definitivo', [['Presunto', '2019-03-12', '2019-03-25']]]] as never };

	it('gives each RFC its entries, and none to one not listed', () => {
		assert.deepEqual(check(index, ['EMP010101AB1', 'PRU850505CD2']), [
			{ rfc: 'EMP010101AB1', entries: [] },
			{ rfc: 'PRU850505CD2', entries: [['69-B', 'Definitivo', [['Presunto', '2019-03-12', '2019-03-25']]]] },
		]);
	});

	it('does not take an inherited name for a listed RFC', () => {
		assert.deepEqual(check(index, ['constructor', '__proto__']), [
			{ rfc: 'constructor', entries: [] },
			{ rfc: '__proto__', entries: [] },
		]);
	});
});

describe('dateText and stageText', () => {
	it('writes dates as Mexico writes them', () => {
		assert.equal(dateText('2019-03-12'), '12/03/2019');
		assert.equal(dateText('2021-04-26 2022-05-25'), '26/04/2021 y 25/05/2022');
		assert.equal(dateText('?'), 'fecha mal escrita en el archivo del SAT');
		assert.equal(dateText(''), '');
	});

	it('says where each date was published', () => {
		assert.equal(
			stageText(['Presunto', '2019-03-12', '2019-03-25']),
			'Presunto: 12/03/2019 en la página del SAT; 25/03/2019 en el DOF',
		);
		assert.equal(stageText(['Definitivo', '', '2019-07-25']), 'Definitivo: 25/07/2019 en el DOF');
		assert.equal(
			stageText(['Presunto', '2019-03-12', '?']),
			'Presunto: 12/03/2019 en la página del SAT; fecha del DOF mal escrita en el archivo del SAT',
		);
		assert.equal(
			stageText(['Definitivo', '?', '2019-07-25']),
			'Definitivo: fecha de la página del SAT mal escrita en su archivo; 25/07/2019 en el DOF',
		);
	});

	it('gives the first publication of list 69 without a place, which its file does not name', () => {
		assert.equal(stageText(['Primera publicación', '2024-03-15', '']), 'Primera publicación: 15/03/2024');
	});
});

describe('listDate', () => {
	it("gives the date a list states, or else its file's, by Mexico City's calendar", () => {
		assert.equal(listDate({ stated: '2026-10-31', modified: '2026-11-18T10:20:34-06:00' }), 'con información al 31/10/2026');
		assert.equal(listDate({ stated: null, modified: '2026-11-25T20:33:50-06:00' }), 'archivo del 25/11/2026');
	});
});

describe('standing and summary', () => {
	const against = { rfc: 'PRU850505CD2', entries: [['69-B', 'Definitivo', []]] as never };
	const exigible = { rfc: 'EMP010101AB1', entries: [['69', 'Exigible', []]] as never };
	const favor = { rfc: 'FIC991231EF3', entries: [['69-B', 'Sentencia favorable', []]] as never };
	const cleared = { rfc: 'AAA010101AA1', entries: [['69-B', 'Desvirtuado', []]] as never };
	const mixed = { rfc: 'BBB010101BB2', entries: [['69-B', 'Sentencia favorable', []], ['69-B', 'Definitivo', []]] as never };
	const clear = { rfc: 'CCC010101CC3', entries: [] };

	it('tells a status against the taxpayer from one in its favor', () => {
		assert.deepEqual(
			[against, exigible, favor, cleared, mixed, clear].map(standing),
			['against', 'against', 'favor', 'favor', 'against', 'clear'],
		);
	});

	it('counts each kind apart', () => {
		assert.equal(
			summary([against, favor, mixed, clear]),
			'De 4 RFC: 2 aparecen en alguna lista, 1 aparece solo como desvirtuado o con sentencia favorable y 1 no aparece.',
		);
		assert.equal(summary([favor, cleared, clear]), 'De 3 RFC: 2 aparecen solo como desvirtuados o con sentencia favorable y 1 no aparece.');
		assert.equal(summary([against, exigible]), 'Los 2 RFC aparecen en alguna lista.');
		assert.equal(summary([clear, clear]), 'Ninguno de los 2 RFC aparece en estas listas.');
	});

	it('speaks of one RFC as one', () => {
		assert.equal(summary([against]), 'El RFC aparece en alguna de las tres listas.');
		assert.equal(summary([favor]), 'El RFC aparece solo como desvirtuado o con sentencia favorable.');
		assert.equal(summary([clear]), 'El RFC no aparece en estas listas.');
		assert.equal(summary([]), '');
	});
});

describe('ageInDays', () => {
	const files = ['2026-11-18T10:20:34-06:00', '2026-11-25T20:33:50-06:00', '2026-10-12T11:18:20-06:00'];

	it("counts from the newest file, by Mexico City's calendar", () => {
		assert.equal(ageInDays(files, Date.parse('2026-11-25T23:59:00-06:00')), 0);
		assert.equal(ageInDays(files, Date.parse('2026-11-26T00:01:00-06:00')), 1);
		// 01:00 in UTC on the 26th is still the 25th in Mexico City.
		assert.equal(ageInDays(files, Date.parse('2026-11-26T01:00:00Z')), 0);
	});

	it(`passes ${STALE_AFTER} days ${STALE_AFTER} days after the newest file`, () => {
		assert.equal(ageInDays(files, Date.parse('2027-01-09T12:00:00-06:00')), STALE_AFTER);
	});
});
