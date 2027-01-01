import { it } from 'node:test';
import assert from 'node:assert/strict';
import { csv, downloads, tables } from './census-files.ts';
import { shareToTenth } from './housing-share.ts';

it('writes UTF-8 CSV with literal zeros, blanks for nulls and escaped punctuation', () => {
	assert.equal(csv(['name', 'a', 'b'], [['Peña, "Norte"', null, 0]]),
		'\uFEFFname,a,b\r\n"Peña, ""Norte""",,0\r\n');
	for (const text of ['=1+2', ' +2', '-2', '@ref', 'a\tb', 'a\rb', 'a\nb']) {
		assert.throws(() => csv(['test'], [[text]]));
	}
	assert.throws(() => csv(['test'], [[Infinity]]));
	assert.throws(() => csv(['test'], [[]]));
	assert.throws(() => csv(['test'], [new Array(1)]), /Incomplete census row/);
	assert.throws(() => csv(['twice', 'twice'], []));
});

function record(table: typeof tables.city, code: string) {
	const row = table.rows.find(([id]) => id === code)!;
	return Object.fromEntries(table.columns.map((c, i) => [c.key, row[i]]));
}

it('exports the name, population and indicator values for each INEGI code exactly once', () => {
	const { country, city } = tables;
	for (const [table, count, pattern] of [[country, 2469, /^\d{5}$/], [city, 2185, /^\d{12}[\dA-Z]$/]] as const) {
		assert.equal(table.rows.length, count);
		assert.equal(new Set(table.rows.map(([id]) => id)).size, count);
		assert.ok(table.rows.every(([id]) => pattern.test(String(id))));
		assert.ok(table.columns.every((c) => c.es && c.en && c.unit && c.unitEs && c.field));
	}
	assert.equal(country.rows.reduce((n, row) => n + Number(row[3]), 0), 126014024);
	assert.equal(record(country, '01001').municipio, 'Aguascalientes');
	const monterrey = record(country, '19039');
	assert.equal(monterrey.habitantes, 1142994);
	assert.equal(monterrey.internet, 77.66);
	assert.equal(record(country, '19040').habitantes, 906);
	assert.equal(record(city, '1904800011469').habitantes, 83);
	assert.equal(record(city, '1904800011469').deshabitadas, null);
	assert.equal(record(city, '1904800011469').empty, null);
	assert.equal(record(city, '1901900010596').empty, 0);
	assert.equal(record(city, '1900600010973').empty, null);
	assert.equal(record(city, '1901900010399').empty, 15.9);
	assert.equal(record(city, '1904504050350').empty, 30);
	assert.equal(shareToTenth({ empty: 37097, homes: 181447 }), 20.4);
});

it('uses the same headings in the tables and bilingual guide', () => {
	const [nation, city, guide] = downloads();
	const lines = guide.body.trim().split('\r\n').slice(1);
	assert.equal(lines.length, 37);
	for (const file of [nation, city]) {
		const fields = lines.filter((row) => row.startsWith(file.name + '.csv,')).map((row) => row.split(',')[1]);
		assert.equal(fields.join(','), file.body.split('\r\n')[0].trim());
	}
	assert.ok(guide.body.includes('TVIVPAR + TVIVPARHAB - VIVPAR_HAB'));
});
