// Tests for sat-listas.ts. Run: node --test src/sat-listas.test.ts
// Every RFC here is made up.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	MAX,
	STALE_AFTER,
	SAT_PAGE,
	ageInDays,
	changeText,
	check,
	compare,
	csvName,
	dateText,
	decodeFile,
	listDate,
	readPrevious,
	readRfcs,
	stageText,
	standing,
	summary,
	toCsv,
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
		const many = Array.from({ length: MAX + 3 }, (_, n) => `AAA${String(n).padStart(6, '0')}AA1`);
		const read = readRfcs(many.join('\n'));
		assert.equal(read.rfcs.length, MAX);
		assert.equal(read.rfcs[MAX - 1], many[MAX - 1]);
		assert.equal(read.extra, 3);
	});

	it('takes the hundreds of suppliers an accountant can have', () => {
		assert.ok(MAX >= 1000);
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

	it('writes large counts as the page does, with a comma', () => {
		assert.equal(summary(Array(1000).fill(clear)), 'Ninguno de los 1,000 RFC aparece en estas listas.');
		assert.equal(
			summary([...Array(1200).fill(clear), against]),
			'De 1,201 RFC: 1 aparece en alguna lista y 1,200 no aparecen.',
		);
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

describe('toCsv', () => {
	const lists = [
		{ key: '69', stated: null, modified: '2026-11-25T20:33:50-06:00' },
		{ key: '69-B', stated: '2026-10-31', modified: '2026-11-18T10:20:34-06:00' },
	];
	const now = Date.parse('2026-12-02T09:05:00Z'); // 03:05 in Mexico City
	const against = { rfc: 'PRU850505CD2', entries: [['69-B', 'Definitivo', [['Presunto', '2019-03-12', '2019-03-25'], ['Definitivo', '', '2019-07-25']]]] as never };
	const favor = { rfc: 'FIC991231EF3', entries: [['69-B', 'Sentencia favorable', []]] as never };
	const clear = { rfc: 'CCC010101CC3', entries: [] };
	const rows = (csv: string) => csv.split('\r\n');

	it('gives a header, one row per entry and one per RFC not found, in order, with CRLF', () => {
		const lines = rows(toCsv([against, clear, favor], lists, now));
		assert.equal(lines[0], '"RFC","Resultado","Lista","Situación","Etapas","Datos del SAT","Revisado (hora de la Ciudad de México)","Fuente"');
		assert.equal(lines.length, 5); // header, three rows, and the empty string after the last CRLF
		assert.equal(lines[4], '');
		assert.deepEqual(lines.slice(1, 4).map((line) => line.split('","')[0]), ['"PRU850505CD2', '"CCC010101CC3', '"FIC991231EF3']);
	});

	it('says what was found, with the stages, the list date, the time and the source', () => {
		const [, row] = rows(toCsv([against], lists, now));
		assert.equal(
			row,
			[
				'PRU850505CD2',
				'Aparece',
				'69-B',
				'Definitivo',
				'Presunto: 12/03/2019 en la página del SAT; 25/03/2019 en el DOF | Definitivo: 25/07/2019 en el DOF',
				'69, archivo del 25/11/2026 · 69-B, con información al 31/10/2026',
				'2026-12-02 03:05',
				SAT_PAGE,
			]
				.map((cell) => `"${cell}"`)
				.join(','),
		);
	});

	it('marks a status in its favor apart, and names every list checked on every row', () => {
		const [, inFavor, notFound] = rows(toCsv([favor, clear], lists, now));
		assert.ok(inFavor.startsWith('"FIC991231EF3","Solo a su favor","69-B","Sentencia favorable",""'));
		assert.ok(notFound.startsWith('"CCC010101CC3","No aparece","","","","69, archivo del 25/11/2026 · 69-B, con información al 31/10/2026"'));
	});

	it("gives every row of an RFC that RFC's result, as its mark on the page does", () => {
		const mixed = { rfc: 'BBB010101BB2', entries: [['69-B', 'Sentencia favorable', []], ['69-B', 'Definitivo', []]] as never };
		const [, first, second] = rows(toCsv([mixed], lists, now));
		assert.ok(first.startsWith('"BBB010101BB2","Aparece","69-B","Sentencia favorable"'));
		assert.ok(second.startsWith('"BBB010101BB2","Aparece","69-B","Definitivo"'));
	});

	it('doubles quotes, and keeps a spreadsheet from reading a cell as a formula', () => {
		const odd = { rfc: 'EMP010101AB1', entries: [['69-B', '=HYPERLINK("x")', [['@Etapa', '', '']]]] as never };
		const [, row] = rows(toCsv([odd], lists, now));
		assert.ok(row.includes(`"'=HYPERLINK(""x"")"`));
		assert.ok(row.includes(`"'@Etapa: "`));
		for (const status of [' =1+1', '\n=1+1', '＝1+1', '\t1', '-1', '+1']) {
			const [, guarded] = rows(toCsv([{ rfc: 'EMP010101AB1', entries: [['69-B', status, []]] as never }], lists, now));
			assert.ok(guarded.includes(`"'${status}"`), JSON.stringify(status));
		}
	});

	it('ends with what was not checked, so the file says it is partial', () => {
		const lines = rows(toCsv([clear], lists, now, { extra: 1200, doubtful: ['EMP01010AB1'] }));
		assert.equal(lines.length, 5);
		assert.ok(lines[2].startsWith('"EMP01010AB1","No revisado: no tiene forma de RFC completo",'));
		assert.ok(lines[3].startsWith(`"","No revisados: 1,200 RFC después de los primeros ${MAX.toLocaleString('en-US')}",`));
		assert.ok(lines[3].includes('"2026-12-02 03:05"'));
	});

	it('gives nothing but the header for no results', () => {
		assert.equal(rows(toCsv([], lists, now)).length, 2);
	});
});

describe('csvName', () => {
	it("names the file by the day of the check, by Mexico City's calendar", () => {
		assert.equal(csvName(Date.parse('2026-12-02T09:05:00Z')), 'listas-sat-2026-12-02.csv');
		assert.equal(csvName(Date.parse('2026-12-03T01:00:00Z')), 'listas-sat-2026-12-02.csv');
	});
});

describe('readPrevious and compare', () => {
	const before = [
		{ key: '69', stated: null, modified: '2026-11-25T20:33:50-06:00' },
		{ key: '69-B', stated: '2026-10-31', modified: '2026-11-18T10:20:34-06:00' },
	];
	const after = [
		{ key: '69', stated: null, modified: '2026-11-25T20:33:50-06:00' },
		{ key: '69-B', stated: '2026-11-30', modified: '2026-12-20T10:00:00-06:00' },
	];
	const then = Date.parse('2026-12-02T09:05:00Z');
	const presunto = { rfc: 'PRU850505CD2', entries: [['69-B', 'Presunto', [['Presunto', '2026-11-20', '']]]] as never };
	const definitivo = { rfc: 'PRU850505CD2', entries: [['69-B', 'Definitivo', [['Definitivo', '2026-12-15', '']]]] as never };
	const fresh = { rfc: 'NUE010101AA1', entries: [['69', 'Exigible', []]] as never };
	const clear = (rfc: string) => ({ rfc, entries: [] });
	const favor = { rfc: 'FIC991231EF3', entries: [['69-B', 'Sentencia favorable', []]] as never };
	const csv = '\uFEFF' + toCsv([presunto, clear('NUE010101AA1'), favor, clear('CCC010101CC3')], before, then, { extra: 0, doubtful: ['EMP01010AB1'] });

	it('reads a CSV this page made: when, the lists, and each RFC with what it had', () => {
		const prev = readPrevious(csv)!;
		assert.equal(prev.when, '2026-12-02 03:05');
		assert.deepEqual(prev.lists, { '69': '69, archivo del 25/11/2026', '69-B': '69-B, con información al 31/10/2026' });
		assert.deepEqual(prev.rfcs, ['PRU850505CD2', 'NUE010101AA1', 'FIC991231EF3', 'CCC010101CC3']);
		assert.deepEqual(prev.had.get('PRU850505CD2'), ['69-B|Presunto']);
		assert.deepEqual(prev.had.get('NUE010101AA1'), []);
	});

	it('reads it after Excel saved it again, quoting only what has a comma', () => {
		const plain = csv.replace(/"([^",]*)"/g, '$1').replaceAll('2026-12-02 03:05', '02/12/2026 03:05');
		const prev = readPrevious(plain)!;
		assert.equal(prev.rfcs.length, 4);
		assert.equal(prev.when, '02/12/2026 03:05');
		assert.deepEqual(prev.had.get('PRU850505CD2'), ['69-B|Presunto']);
		assert.equal(prev.lists['69-B'], '69-B, con información al 31/10/2026');
	});

	it('reads one saved with semicolons, as Excel in some languages does', () => {
		const semi = '\uFEFFRFC;Resultado;Lista;Situación;Etapas;Datos del SAT;Revisado (hora de la Ciudad de México);Fuente\r\nPRU850505CD2;Aparece;69-B;Presunto;;69-B, con información al 31/10/2026;2026-12-02 03:05;x\r\n';
		assert.deepEqual(readPrevious(semi)!.had.get('PRU850505CD2'), ['69-B|Presunto']);
	});

	it('reads it pasted from Excel, with tabs, in another Unicode form, and in lowercase', () => {
		const tabs = csv.replace(/"/g, '').replaceAll(',', '\t').replaceAll('69\t archivo', '69, archivo').replaceAll('69-B\t con', '69-B, con');
		assert.deepEqual(readPrevious(tabs)!.had.get('PRU850505CD2'), ['69-B|Presunto']);
		const nfd = csv.normalize('NFD');
		assert.equal(readPrevious(nfd)!.lists['69-B'], '69-B, con información al 31/10/2026');
		assert.deepEqual(readPrevious(csv.replace('"PRU850505CD2"', '"pru850505cd2 "'))!.rfcs[0], 'PRU850505CD2');
		const spaced = ' RFC;Resultado;Lista;Situación\r\nPRU850505CD2;Aparece;69-B;Presunto\r\n';
		assert.deepEqual(readPrevious(spaced)!.had.get('PRU850505CD2'), ['69-B|Presunto']);
	});

	it('is null for any other file, and for a short row, without failing', () => {
		assert.equal(readPrevious('RFC,Resultado,Lista,Situación\nPRU850505CD2'), null);
		assert.equal(readPrevious('RFC,Proveedor\nPRU850505CD2,Empresa'), null);
		assert.equal(readPrevious('PRU850505CD2'), null);
		assert.equal(readPrevious(''), null);
	});

	it('tells who appears for the first time, whose situation changed, who left, and who stayed the same', () => {
		const prev = readPrevious(csv)!;
		const changes = compare(prev, [definitivo, fresh, clear('FIC991231EF3'), clear('CCC010101CC3'), clear('OTR010101AA1')]);
		assert.deepEqual(Object.fromEntries(changes), {
			PRU850505CD2: 'changed',
			NUE010101AA1: 'new',
			FIC991231EF3: 'gone',
			CCC010101CC3: 'same',
		});
	});

	it('counts a record that disappeared, though its status is still there', () => {
		const twice = { rfc: 'PRU850505CD2', entries: [['69-B', 'Presunto', []], ['69-B', 'Presunto', []]] as never };
		const prev = readPrevious(toCsv([twice], before, then))!;
		assert.deepEqual(Object.fromEntries(compare(prev, [presunto])), { PRU850505CD2: 'changed' });
		assert.deepEqual(Object.fromEntries(compare(prev, [twice])), { PRU850505CD2: 'same' });
	});

	it('speaks of one RFC as one, and of none', () => {
		const prev = readPrevious(toCsv([presunto], before, then))!;
		assert.equal(
			changeText(prev, compare(prev, [definitivo]), after),
			'Desde tu revisión del 2026-12-02 03:05, el SAT actualizó la lista 69-B. El RFC de entonces cambió de situación.',
		);
		assert.equal(
			changeText(prev, compare(prev, [presunto]), before),
			'Desde tu revisión del 2026-12-02 03:05, las listas de esta página no han cambiado, y el RFC de entonces tampoco.',
		);
		assert.equal(
			changeText(prev, compare(prev, [fresh]), before),
			'Desde tu revisión del 2026-12-02 03:05, las listas de esta página no han cambiado. Ninguno de los RFC de entonces se revisó esta vez.',
		);
	});

	it('does not claim a list stayed the same when the file has no date for it, nor a blank date', () => {
		const bare = 'RFC,Resultado,Lista,Situación\r\nPRU850505CD2,Aparece,69-B,Presunto\r\n';
		const prev = readPrevious(bare)!;
		assert.equal(
			changeText(prev, compare(prev, [presunto]), before),
			'Desde tu revisión anterior, no se sabe si el SAT actualizó las listas 69 y 69-B: tu archivo no trae su fecha. El RFC de entonces no cambió.',
		);
	});

	it('says what changed in one line, and which lists the SAT updated in between', () => {
		const prev = readPrevious(csv)!;
		const changes = compare(prev, [definitivo, fresh, clear('FIC991231EF3'), clear('CCC010101CC3')]);
		assert.equal(
			changeText(prev, changes, after),
			'Desde tu revisión del 2026-12-02 03:05, el SAT actualizó la lista 69-B. De los 4 RFC de entonces: 1 aparece por primera vez, 1 cambió de situación y 1 ya no aparece.',
		);
		const same = compare(prev, [presunto, clear('NUE010101AA1'), favor, clear('CCC010101CC3')]);
		assert.equal(
			changeText(prev, same, before),
			'Desde tu revisión del 2026-12-02 03:05, las listas de esta página no han cambiado, y ninguno de los 4 RFC cambió.',
		);
	});
});
