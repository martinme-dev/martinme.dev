import { it } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeVisits, type Day } from './visits.ts';
import data from './data/visits.json' with { type: 'json' };

function day(n: number): Day {
	return { views: n, pages: { '/': n }, countries: { MX: n }, hours: [n, ...Array(23).fill(0)] };
}

it('groups by Monterrey dates across Sunday, Monday and the new year, with missing days left blank', () => {
	const report = summarizeVisits({ '2024-01-03': day(0), '2024-01-01': day(3), '2023-12-31': day(8) });
	assert.equal(report.total, 11);
	assert.deepEqual(report.peak, { date: '2023-12-31', views: 8 });
	assert.deepEqual(report.hours[0], [3, 0, 0, 0, 0, 0, 8]);
	assert.deepEqual(report.weeks[1].cells.map((c) => c.views), [3, null, 0, null, null, null, null]);
	assert.equal(report.countries[0].first, '2023-12-31');
	assert.deepEqual(report.pages, [{ path: '/', views: 11 }]);
});

it('keeps a year of calendar weeks without throwing away earlier totals', () => {
	const report = summarizeVisits({ '2021-04-01': day(50), '2023-03-01': day(5) });
	assert.equal(report.weeks.length, 52);
	assert.equal(report.total, 55);
	assert.equal(report.maxDay, 5);
	assert.equal(report.peak?.views, 50);
	assert.equal(summarizeVisits({}).total, 0);
	assert.deepEqual(summarizeVisits({}).weeks, []);
});

it('rejects inconsistent or negative counts rather than publishing discrepant charts', () => {
	for (const bad of [
		{ hours: [1] }, { countries: { MX: -1, US: 2 } }, { views: 2 }, { pages: {} }, { hours: Array(24).fill(0) },
	]) {
		assert.throws(() => summarizeVisits({ '2024-02-01': { ...day(1), ...bad } }));
	}
	assert.throws(() => summarizeVisits({ '2024-02-30': day(2) }));
});

it('reconciles every published page view in all three breakdowns', () => {
	const report = summarizeVisits(data.days);
	const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
	assert.equal(sum(report.countries.map((c) => c.views)), report.total);
	assert.equal(sum(report.pages.map((p) => p.views)), report.total);
	assert.equal(sum(report.hours.flat()), report.total);
});
