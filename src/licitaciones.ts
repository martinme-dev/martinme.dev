// The logic of /licitaciones, kept apart from the page so it can be tested without a browser:
//   node --test src/licitaciones.test.ts
// Days and hours are counted in central Mexico's offset, the one that
// scripts/licitaciones/build.py stamps on the data, whatever the visitor's own time zone.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MEXICO = -6 * HOUR;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** After this many days without a refresh, the page warns that its data is old. */
export const STALE_AFTER = 3;

/** A procedure is new for this long after it was published, counted back from the date of the data. */
export const NEW_HOURS = 48;
export const NEW_FOR = NEW_HOURS * HOUR;

/** What the visitor typed and chose. */
export type Search = { q: string; state: string; kind: string; recent: boolean };
/** One procedure, as the page needs it to decide whether to show it. `text` comes folded. */
export type Row = { text: string; state: string; kind: string; closes: number; clarify?: number; recent: boolean };
export type Filter = { words: string[]; state: string; kind: string; recent: boolean };

/** Text in lowercase and without accents, so «pavimentacion» finds «PAVIMENTACIÓN». */
export function fold(text: string): string {
	return text
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
}

export function words(query: string): string[] {
	return fold(query).split(' ').filter(Boolean);
}

// A date in this file can tell us a deadline is ahead. Only the official notice can confirm its status.
const ahead = (row: Row, now: number) => row.closes > now;

/** Match a row against the selected state, kind, publication window and words. */
export function shows(row: Row, filter: Filter, now: number): boolean {
	return (
		ahead(row, now) &&
		(!filter.state || row.state === filter.state) &&
		(!filter.kind || row.kind === filter.kind) &&
		(!filter.recent || row.recent) &&
		filter.words.every((word) => row.text.includes(word))
	);
}

/** Whether a procedure counts as new: published in the two days before the date of the data. */
export function isRecent(published: number, asOf: number): boolean {
	return published <= asOf && asOf - published < NEW_FOR;
}

/**
 * The title and the description to show. A title that is only a code gives way to the
 * description, and is kept as `code` so it can still be shown and searched. A description that
 * starts by repeating the title shows only what it adds.
 */
export function titled(title: string, desc?: string): { title: string; desc?: string; code?: string } {
	if (!desc) return { title };
	if (!/\p{L}{3}/u.test(title)) return { title: desc, code: title };
	if (!desc.startsWith(title)) return { title, desc };
	// The platform cuts a title at 80 characters, sometimes inside a word. Then start at that word.
	const letter = /[\p{L}\p{N}]/u;
	const inside = letter.test(title.at(-1) ?? '') && letter.test(desc[title.length] ?? '');
	const from = inside ? desc.lastIndexOf(' ', title.length) + 1 : title.length;
	const more = desc.slice(from).replace(/^[\s.,;:-]+/, '');
	return more ? { title, desc: `… ${more}` } : { title };
}

/** A value from an address, kept only if it is one of the choices on offer. */
export function pick(value: string, options: string[]): string {
	return options.includes(value) ? value : '';
}

// The calendar day of a moment in Mexico City, as a count of days.
const day = (moment: number) => Math.floor((moment + MEXICO) / DAY);

export function closesIn(closes: number, now: number): string {
	const days = day(closes) - day(now);
	if (days <= 0) return 'Cierra hoy';
	if (days === 1) return 'Cierra mañana';
	return `Cierra en ${days} días`;
}

// Count the results each option would show if chosen now. The other filters stay in effect.
// The empty option means all states or all kinds, including rows with an unspecified field.
export function availability(rows: Row[], filter: Filter, now: number) {
	const anyState = { ...filter, state: '' };
	const anyKind = { ...filter, kind: '' };
	const recentOnly = { ...filter, recent: true };
	const states = new Map<string, number>();
	const kinds = new Map<string, number>();
	const tally = (counts: Map<string, number>, key: string) => {
		counts.set('', (counts.get('') ?? 0) + 1);
		if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
	};
	let total = 0, recent = 0, count = 0;
	// The day labels also change at midnight in central Mexico.
	let nextChange = (day(now) + 1) * DAY - MEXICO;
	const visible = rows.map((row) => {
		if (!ahead(row, now)) return false;
		total++;
		nextChange = Math.min(nextChange, row.closes);
		if (row.clarify && row.clarify > now) nextChange = Math.min(nextChange, row.clarify);
		if (shows(row, anyState, now)) tally(states, row.state);
		if (shows(row, anyKind, now)) tally(kinds, row.kind);
		if (shows(row, recentOnly, now)) recent++;
		const show = shows(row, filter, now);
		if (show) count++;
		return show;
	});
	return { total, count, states, kinds, recent, visible, nextChange };
}

/** Whole calendar days since the date of the data. */
export function dataAge(asOf: number, now: number): number {
	return day(now) - day(asOf);
}

/** «27 nov, 08:30» in Mexico City, with the year when it isn't the one given. */
export function dateLabel(moment: number, year?: number): string {
	const wall = new Date(moment + MEXICO);
	const two = (n: number) => String(n).padStart(2, '0');
	const date = `${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]}`;
	const dated = wall.getUTCFullYear() === year ? date : `${date} ${wall.getUTCFullYear()}`;
	return `${dated}, ${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())}`;
}

export function resultsLabel(count: number, total?: number): string {
	if (total === 0) return 'Ya pasaron todas las fechas de cierre de este archivo.';
	if (count === 0) return 'Sin resultados. Prueba con otra palabra o quita un filtro.';
	const n = String(count).replace(/\B(?=(\d{3})+$)/g, ',');
	return count === 1 ? `${n} resultado` : `${n} resultados`;
}

/** The address of a search, so it can be saved or shared: «?q=limpieza&estado=SONORA». */
export function writeQuery(search: Search): string {
	const params = new URLSearchParams();
	if (search.q.trim()) params.set('q', search.q.trim());
	if (search.state) params.set('estado', search.state);
	if (search.kind) params.set('tipo', search.kind);
	if (search.recent) params.set('nuevas', '1');
	const text = params.toString();
	return text ? `?${text}` : '';
}

export function readQuery(query: string): Search {
	const params = new URLSearchParams(query);
	return {
		q: params.get('q') ?? '',
		state: params.get('estado') ?? '',
		kind: params.get('tipo') ?? '',
		recent: params.get('nuevas') === '1',
	};
}
