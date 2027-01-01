// The input is already grouped by date and hour in Monterrey. Treat the day keys as dates,
// independent of the time zone of the machine building the site.
export type Day = {
	views: number;
	countries: Record<string, number>;
	hours: number[];
	pages: Record<string, number>;
};

const DAY = 86_400_000;
const mondayFirst = (time: number) => (new Date(time).getUTCDay() + 6) % 7;
const monday = (date: string) => {
	const time = Date.parse(date);
	return time - mondayFirst(time) * DAY;
};
const dayKey = (time: number) => new Date(time).toISOString().slice(0, 10);

function verify(date: string, day: Day) {
	if (!Number.isFinite(Date.parse(date)) || dayKey(Date.parse(date)) !== date || day.hours.length !== 24) {
		throw new Error(`Expected a date and 24 hourly counts for ${date}`);
	}
	// Every recorded page view contributes once to each of the three breakdowns.
	for (const values of [day.hours, Object.values(day.countries), Object.values(day.pages)]) {
		if (values.some((n) => !Number.isSafeInteger(n) || n < 0) || values.reduce((s, n) => s + n, 0) !== day.views) {
			throw new Error(`Page views do not reconcile for ${date}`);
		}
	}
}

function calendar(days: Record<string, Day>, dates: string[]) {
	if (!dates.length) return [];
	const last = monday(dates.at(-1)!);
	const start = Math.max(monday(dates[0]), last - 51 * 7 * DAY);
	const weeks = [];
	for (let t = start; t <= last; t += 7 * DAY) {
		const cells = Array.from({ length: 7 }, (_, i) => {
			const date = dayKey(t + i * DAY);
			// A missing date is different from a recorded zero.
			return { date, views: days[date]?.views ?? null };
		});
		weeks.push({ monday: dayKey(t), cells });
	}
	return weeks;
}

export function summarizeVisits(days: Record<string, Day>) {
	const dates = Object.keys(days).sort();
	const byCountry = new Map<string, { views: number; first: string }>();
	const byPage = new Map<string, number>();
	const hours = Array.from({ length: 24 }, () => Array<number>(7).fill(0));
	let total = 0;
	let peak: { date: string; views: number } | undefined;
	for (const date of dates) {
		const day = days[date];
		verify(date, day);
		total += day.views;
		if (!peak || peak.views < day.views) peak = { date, views: day.views };
		for (const [code, views] of Object.entries(day.countries)) {
			const country = byCountry.get(code) ?? { views: 0, first: date };
			country.views += views;
			byCountry.set(code, country);
		}
		for (const [path, views] of Object.entries(day.pages)) {
			byPage.set(path, (byPage.get(path) ?? 0) + views);
		}
		const weekday = mondayFirst(Date.parse(date));
		day.hours.forEach((n, h) => { hours[h][weekday] += n; });
	}
	const countries = Array.from(byCountry, ([code, value]) => ({ code, ...value }))
		.sort((a, b) => b.views - a.views || a.first.localeCompare(b.first) || a.code.localeCompare(b.code));
	const pages = Array.from(byPage, ([path, views]) => ({ path, views }))
		.sort((a, b) => b.views - a.views || a.path.localeCompare(b.path));
	const weeks = calendar(days, dates);
	const maxDay = Math.max(0, ...weeks.flatMap((row) => row.cells.map((c) => c.views ?? 0)));
	const maxHour = Math.max(...hours.flat());
	return { dates, total, countries, pages, peak, weeks, maxDay, hours, maxHour };
}
