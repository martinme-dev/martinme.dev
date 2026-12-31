// The logic of /listas-sat, kept apart from the page so it can be tested without a browser:
//   node --test src/sat-listas.test.ts
// It reads the index that scripts/sat-listas/build.py writes, src/data/sat-listas.json. The check
// runs in the visitor's browser, so the RFC they paste never leave it.

const DAY = 86_400_000;
// Central Mexico has kept one offset all year since 2022, the one build.py stamps on its dates.
const MEXICO = -6 * 3_600_000;

/** At most this many RFC are checked at once: an accountant's clients can have hundreds of suppliers. */
export const MAX = 1000;
/** Past this many results, the page lists only the RFC that appear, and folds the rest into one line. */
export const SHOWN = 50;
/** Past this many days after the newest of the SAT's files, the page warns that its copy may be old. */
export const STALE_AFTER = 45;
/** Past this many days after the last day of the DOF read, it warns apart: a notice of article 49 Bis gives 30 days in all. */
export const DOF_STALE_AFTER = 10;

/** The SAT's page that publishes three of the lists, and their files. */
export const SAT_PAGE = 'https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html';

/** The Diario Oficial de la Federación, where the SAT names each taxpayer of article 49 Bis. */
export const DOF_PAGE = 'https://dof.gob.mx/';

/** A stage of an entry: its name, and its dates on the SAT's page and in the DOF ('' none, '?' unreadable). */
export type Stage = [name: string, sat: string, dof: string];
/** One row of one list: the list, the status, the stages that have a date, and the code of its notice in the DOF if it has its own. */
export type Entry = [list: string, status: string, stages: Stage[], notice?: number];
/** What the index says of a list: the date it is current to, and its file's, or how many notices when it has no file. */
export type List = { key: string; stated: string | null; modified: string | null; rows?: number };
export type Index = Record<string, Entry[]>;
export type Result = { rfc: string; entries: Entry[] };
export type Read = { rfcs: string[]; extra: number; doubtful: string[] };
/** Whether an RFC appears with some status against it, only with statuses in its favor, or not at all. */
export type Standing = 'against' | 'favor' | 'clear';

/** What each list is and what each status means, in plain words, from the SAT's own page. */
export const LISTS: Record<string, { title: string; what: string; statuses: Record<string, string> }> = {
	'69': {
		title: 'Artículo 69: créditos fiscales exigibles',
		what: 'Contribuyentes que el SAT publica por tener créditos fiscales exigibles. Es una de las listas del artículo 69 del Código Fiscal de la Federación; las demás (firmes, no localizados, cancelados y otras) no están en esta página.',
		statuses: { Exigible: 'Aparece en la lista de créditos fiscales exigibles.' },
	},
	'69-B': {
		title: 'Artículo 69-B: operaciones inexistentes (EFOS)',
		what: 'Contribuyentes cuyas operaciones el SAT presumió inexistentes, porque detectó que facturaban sin tener los activos, el personal o la capacidad para hacerlo, o porque no fueron localizados. Unos quedaron como definitivos; otros desvirtuaron la presunción o ganaron una sentencia. Es la lista que muchos llaman de EFOS o «lista negra».',
		statuses: {
			Presunto: 'El SAT presume que las operaciones de sus facturas no existen.',
			Desvirtuado: 'Desvirtuó ante el SAT los hechos de la presunción.',
			Definitivo: 'No desvirtuó la presunción, y el SAT lo publicó como definitivo.',
			'Sentencia favorable': 'Obtuvo una sentencia a su favor.',
		},
	},
	'69-B Bis': {
		title: 'Artículo 69-B Bis: pérdidas fiscales transmitidas indebidamente',
		what: 'Contribuyentes que, según el SAT, recibieron de forma indebida el derecho a disminuir pérdidas fiscales de otra sociedad, por una fusión, escisión, reestructura o cambio de accionistas.',
		statuses: {
			Definitivo: 'No desvirtuó la presunción, y el SAT lo publicó como definitivo.',
			'Sentencia favorable': 'Obtuvo una sentencia a su favor.',
		},
	},
	// From the notices themselves and from fraction X of the article, both read in the DOF on 2026-12-20.
	'49 Bis': {
		title: 'Artículo 49 Bis: comprobantes fiscales falsos',
		what: 'Contribuyentes que, según resolvió el SAT, no desvirtuaron la presunción de que sus facturas (CFDI) son falsas. No están en los archivos de datos abiertos del SAT: los publica uno por uno en el Diario Oficial de la Federación (DOF) desde el 10 de julio de 2026, y esta página lee esos avisos.',
		statuses: {
			'Comprobantes falsos':
				'El SAT resolvió que este contribuyente no desvirtuó la presunción, y sus comprobantes se consideran falsos. A quien les dio efecto fiscal, el artículo le da 30 días naturales, contados desde la publicación en el DOF, para revertirlo con una declaración complementaria; si no lo hace, el SAT le restringe temporalmente el sello digital con el que factura.',
		},
	},
};

const RFC = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
const TOKEN = /[A-Z0-9Ñ&.-]+/g;
// The page's own CSV brings links, and a part of one can look like a mistyped RFC.
const LINK = /HTTPS?:\/\/[^\s"',;]+/g;
// build.py's name for the one date of list 69, whose file doesn't say where it was published.
const FIRST = 'Primera publicación';
// The statuses in which the taxpayer cleared the presumption or won in court, as the SAT names them.
const IN_FAVOR = new Set(['Desvirtuado', 'Sentencia favorable']);

/** The text of an uploaded file. Excel's plain CSV is Windows-1252: read as UTF-8, an Ñ would turn one RFC into another. */
export function decodeFile(bytes: Uint8Array): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

/**
 * The text of a file the visitor chose, or null when the browser can't read it after all: a file
 * moved or deleted since, or one in a cloud folder that did not download.
 */
export async function fileText(file: Blob): Promise<string | null> {
	try {
		return decodeFile(new Uint8Array(await file.arrayBuffer()));
	} catch {
		return null;
	}
}

/** The RFC in what a visitor pasted or uploaded: in order, once each, at most MAX; and what looks like a mistyped one. */
export function readRfcs(text: string): Read {
	const found = new Set<string>();
	const doubtful = new Set<string>();
	for (const raw of text.normalize('NFC').toUpperCase().replace(LINK, ' ').match(TOKEN) ?? []) {
		const token = raw.replace(/[.-]/g, '');
		if (RFC.test(token)) found.add(token);
		else if (token.length >= 9 && token.length <= 15 && /[A-ZÑ&]/.test(token) && /([0-9].*){4}/.test(token)) {
			doubtful.add(token);
		}
	}
	const all = [...found];
	return { rfcs: all.slice(0, MAX), extra: Math.max(0, all.length - MAX), doubtful: [...doubtful] };
}

/** Each RFC with its entries in the index; none for an RFC that isn't there. */
export function check(index: Index, rfcs: string[]): Result[] {
	return rfcs.map((rfc) => ({ rfc, entries: Object.hasOwn(index, rfc) ? index[rfc] : [] }));
}

/** A date of the index as Mexico writes it: 12/03/2019, or two joined by «y». */
export function dateText(value: string): string {
	if (value === '?') return 'fecha mal escrita en el archivo del SAT';
	return value
		.split(' ')
		.filter(Boolean)
		.map((iso) => iso.split('-').reverse().join('/'))
		.join(' y ');
}

/** A stage in words, with where each date was published. */
export function stageText([name, sat, dof]: Stage): string {
	if (name === FIRST && !dof) return `${name}: ${dateText(sat)}`;
	const parts = [];
	if (sat) parts.push(sat === '?' ? 'fecha de la página del SAT mal escrita en su archivo' : `${dateText(sat)} en la página del SAT`);
	if (dof) parts.push(dof === '?' ? 'fecha del DOF mal escrita en el archivo del SAT' : `${dateText(dof)} en el DOF`);
	return `${name}: ${parts.join('; ')}`;
}

/** Where an entry can be checked: its own notice in the DOF when it has one, or else the SAT's page. */
export function sourceOf([, , stages, notice]: Entry): string {
	return notice ? `${DOF_PAGE}nota_detalle.php?codigo=${notice}&fecha=${dateText(stages[0][2])}` : SAT_PAGE;
}

/**
 * How current a list is: the date it states, or else its file's date (stamped in central Mexico's time).
 * A list with no file is read notice by notice: how many there are, and the last day of the DOF read.
 */
export function listDate({ stated, modified, rows = 0 }: Omit<List, 'key'>): string {
	if (!modified) return `${rows.toLocaleString('en-US')} aviso${rows === 1 ? '' : 's'} del DOF al ${dateText(stated ?? '')}`;
	return stated ? `con información al ${dateText(stated)}` : `archivo del ${dateText(modified.slice(0, 10))}`;
}

/** Whether an RFC appears with some status against it, only with statuses in its favor, or not at all. */
export function standing(result: Result): Standing {
	if (!result.entries.length) return 'clear';
	return result.entries.some(([, status]) => !IN_FAVOR.has(status)) ? 'against' : 'favor';
}

/** One line on what was found: with a status against them, only in their favor, or not at all. */
export function summary(results: Result[]): string {
	const n = results.length;
	if (!n) return '';
	const fmt = (k: number) => k.toLocaleString('en-US');
	const count: Record<Standing, number> = { against: 0, favor: 0, clear: 0 };
	for (const result of results) count[standing(result)] += 1;
	if (n === 1) {
		if (count.against) return 'El RFC aparece en alguna de las cuatro listas.';
		if (count.favor) return 'El RFC aparece solo como desvirtuado o con sentencia favorable.';
		return 'El RFC no aparece en estas listas.';
	}
	if (count.against === n) return `Los ${fmt(n)} RFC aparecen en alguna lista.`;
	if (count.favor === n) return `Los ${fmt(n)} RFC aparecen solo como desvirtuados o con sentencia favorable.`;
	if (count.clear === n) return `Ninguno de los ${fmt(n)} RFC aparece en estas listas.`;
	const verb = (k: number) => (k === 1 ? 'aparece' : 'aparecen');
	const parts = [];
	if (count.against) parts.push(`${fmt(count.against)} ${verb(count.against)} en alguna lista`);
	if (count.favor) {
		parts.push(`${fmt(count.favor)} ${verb(count.favor)} solo como desvirtuado${count.favor === 1 ? '' : 's'} o con sentencia favorable`);
	}
	if (count.clear) parts.push(`${fmt(count.clear)} no ${verb(count.clear)}`);
	return `De ${fmt(n)} RFC: ${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}.`;
}

const day = (ms: number) => Math.floor((ms + MEXICO) / DAY);

/** Days since the newest of the files, by Mexico City's calendar. */
export function ageInDays(files: string[], now: number): number {
	return day(now) - Math.max(...files.map((file) => day(Date.parse(file))));
}

/** How long ago a date was, by the same calendar: «hoy», «hace 1 día», «hace 163 días». */
export function ago(iso: string, now: number): string {
	const days = ageInDays([`${iso}T00:00:00-06:00`], now);
	return days < 1 ? 'hoy' : `hace ${days.toLocaleString('en-US')} día${days === 1 ? '' : 's'}`;
}

/** The date and time of a check in central Mexico's time, written 2026-12-02 03:05 so no spreadsheet reads day for month. */
function checkedAt(now: number): string {
	return new Date(now + MEXICO).toISOString().slice(0, 16).replace('T', ' ');
}

/** The name of the file a check is saved in, by the day of the check: listas-sat-2026-12-02.csv. */
export function csvName(now: number): string {
	return `listas-sat-${new Date(now + MEXICO).toISOString().slice(0, 10)}.csv`;
}

// A spreadsheet may read a cell that starts with one of these, after spaces, as a formula; a leading ' keeps it text.
const FORMULA = /^[\s\u3000]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;
const cell = (value: string) => `"${(FORMULA.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

/**
 * The result of a check as CSV, for the visitor to keep: one row per entry (each with its RFC's result), one per RFC not found,
 * with the date of each list, when the check was made and where the data comes from. Built in the
 * browser, so nothing leaves it.
 */
export function toCsv(
	results: Result[],
	lists: List[],
	now: number,
	left: { extra: number; doubtful: string[] } = { extra: 0, doubtful: [] },
): string {
	// Every row carries the date of every list, so a file kept as a record, or brought back next time, has them all.
	const dates = lists.map((list) => `${list.key}, ${listDate(list)}`).join(' · ');
	const when = checkedAt(now);
	const RESULT: Record<Standing, string> = { against: 'Aparece', favor: 'Solo a su favor', clear: 'No aparece' };
	const lines = [['RFC', 'Resultado', 'Lista', 'Situación', 'Etapas', 'Datos del SAT', 'Revisado (hora de la Ciudad de México)', 'Fuente']];
	for (const result of results) {
		if (!result.entries.length) {
			lines.push([result.rfc, RESULT.clear, '', '', '', dates, when, `${SAT_PAGE} · ${DOF_PAGE}`]);
		}
		for (const entry of result.entries) {
			const [key, status, stages] = entry;
			lines.push([
				result.rfc,
				RESULT[standing(result)],
				key,
				status,
				stages.map(stageText).join(' | '),
				dates,
				when,
				sourceOf(entry),
			]);
		}
	}
	// What was not checked goes at the end, so a file kept as a record says it is partial.
	for (const token of left.doubtful) lines.push([token, 'No revisado: no tiene forma de RFC completo', '', '', '', '', when, '']);
	if (left.extra) {
		const n = (k: number) => k.toLocaleString('en-US');
		lines.push(['', `No revisados: ${n(left.extra)} RFC después de los primeros ${n(MAX)}`, '', '', '', '', when, '']);
	}
	return lines.map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** A check this page made before, read back from its CSV: when, the date of each list then, and what each RFC had. */
export type Previous = { when: string; lists: Record<string, string>; rfcs: string[]; had: Map<string, string[]> };
/** What happened to an RFC since that check; «unseen», that it is on a list which that check did not include. */
export type Change = 'new' | 'changed' | 'gone' | 'same' | 'unseen';

/** The rows of a CSV: fields split on the delimiter, quotes undone, quoted line breaks kept. */
function parseCsv(text: string, delimiter: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;
	const endField = () => {
		row.push(field);
		field = '';
	};
	const endRow = () => {
		endField();
		rows.push(row);
		row = [];
	};
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c !== '"') field += c;
			else if (text[i + 1] === '"') {
				field += '"';
				i++;
			} else quoted = false;
		} else if (c === '"') quoted = true;
		else if (c === delimiter) endField();
		else if (c === '\r' || c === '\n') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			endRow();
		} else field += c;
	}
	if (field || row.length) endRow();
	return rows;
}

const HEADER = ['RFC', 'Resultado', 'Lista', 'Situación'];

/**
 * A CSV this page made, read back, or null for any other file. It is read by its header, so a file
 * that Excel saved again, or that was pasted from Excel, with semicolons, tabs or fewer quotes, still reads.
 */
export function readPrevious(text: string): Previous | null {
	try {
		const clean = text.normalize('NFC').replace(/^\uFEFF/, '');
		const first = clean.slice(0, clean.search(/\r|\n|$/));
		const count = (c: string) => first.split(c).length;
		const delimiter = ['\t', ';', ','].reduce((best, c) => (count(c) > count(best) ? c : best), ',');
		const [head, ...rows] = parseCsv(clean, delimiter);
		if (!head || HEADER.some((name, i) => head[i]?.trim() !== name)) return null;
		const at = (name: string) => head.findIndex((title) => title.trim().startsWith(name));
		const [dates, checked] = [at('Datos del SAT'), at('Revisado')];
		const previous: Previous = { when: '', lists: {}, rfcs: [], had: new Map() };
		for (const row of rows) {
			if (row.length < HEADER.length) continue;
			const [rfc, result, key, status] = row.map((value) => value.trim());
			const id = rfc.toUpperCase();
			if (!RFC.test(id) || result.startsWith('No revisad')) continue;
			if (!previous.had.has(id)) {
				previous.rfcs.push(id);
				previous.had.set(id, []);
			}
			if (key) previous.had.get(id)!.push(`${key}|${status}`);
			previous.when ||= row[checked]?.trim() ?? '';
			for (const one of (row[dates] ?? '').split(' · ')) {
				const name = one.slice(0, one.indexOf(', ')).trim();
				if (name && one.includes(', ')) previous.lists[name] = one.trim();
			}
		}
		return previous.rfcs.length ? previous : null;
	} catch {
		return null;
	}
}

// The lists that the page checks now and that check did not include. A file with no dates at all doesn't say which it had.
const missing = (previous: Previous, key: string) => Object.keys(previous.lists).length > 0 && !previous.lists[key];

/**
 * For each RFC of the earlier check that was checked again, what happened to it since, on the lists that check
 * included: one that the page took up later says nothing of what the SAT did in between.
 */
export function compare(previous: Previous, results: Result[]): Map<string, Change> {
	const changes = new Map<string, Change>();
	for (const { rfc, entries } of results) {
		const was = previous.had.get(rfc);
		if (!was) continue;
		// Compared with repeats: an RFC can have two records with the same status in one list.
		const known = entries.filter(([key]) => !missing(previous, key));
		const now = known.map(([key, status]) => `${key}|${status}`).sort();
		const then = [...was].sort();
		const rest: Change = known.length < entries.length ? 'unseen' : now.length || !then.length ? 'same' : 'gone';
		if (!then.length && now.length) changes.set(rfc, 'new');
		else if (!now.length || then.join('\n') === now.join('\n')) changes.set(rfc, rest);
		else changes.set(rfc, 'changed');
	}
	return changes;
}

// What tells one version of a list from another. Reading the DOF further on changes nothing by itself: a new notice does.
const version = (text: string) => text.replace(/( avisos? del DOF) al .*$/, '$1');

/**
 * One line on what changed since the earlier check: the lists the SAT updated, and the RFC that moved.
 * List 69 states no date of its own, so its date is its file's: a file fetched again with a new date reads as updated.
 */
export function changeText(previous: Previous, results: Result[], lists: List[]): string {
	const changes = compare(previous, results);
	const fmt = (k: number) => k.toLocaleString('en-US');
	const join = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0]);
	const name = (keys: string[]) => `${keys.length === 1 ? 'la lista' : 'las listas'} ${join(keys)}`;
	const added = lists.filter((list) => missing(previous, list.key)).map((list) => list.key);
	const unknown = Object.keys(previous.lists).length ? [] : lists.map((list) => list.key);
	const updated = lists
		.filter((list) => previous.lists[list.key] && version(previous.lists[list.key]) !== version(`${list.key}, ${listDate(list)}`))
		.map((list) => list.key);
	const since = previous.when ? `Desde tu revisión del ${previous.when}` : 'Desde tu revisión anterior';
	const steady = !updated.length && !unknown.length;
	const head = updated.length
		? `el SAT actualizó ${name(updated)}`
		: unknown.length
			? `no se sabe si el SAT actualizó ${name(unknown)}: tu archivo no trae su fecha`
			: `las listas de ${added.length ? 'entonces' : 'esta página'} no han cambiado`;
	const n = changes.size;
	const there = results.filter(({ rfc, entries }) => changes.has(rfc) && entries.some(([key]) => added.includes(key))).length;
	const who = n === 1 ? `el RFC ${there ? '' : 'no '}aparece` : there ? `${fmt(there)} de ellos aparece${there === 1 ? '' : 'n'}` : 'ninguno aparece';
	const apart = added.length ? ` Esa revisión no incluyó ${name(added)}, y ${who} en ella${added.length === 1 ? '' : 's'}.` : '';
	if (!n) return `${since}, ${head}. Ninguno de los RFC de entonces se revisó esta vez.`;
	const count: Record<Change, number> = { new: 0, changed: 0, gone: 0, same: 0, unseen: 0 };
	for (const change of changes.values()) count[change] += 1;
	if (count.same + count.unseen === n) {
		if (steady) return `${since}, ${head}, y ${n === 1 ? 'el RFC de entonces tampoco' : `ninguno de los ${fmt(n)} RFC cambió`}.${apart}`;
		return `${since}, ${head}. ${n === 1 ? 'El RFC de entonces no cambió' : `Ninguno de los ${fmt(n)} RFC de entonces cambió`}.${apart}`;
	}
	if (n === 1) {
		const what = count.new ? 'aparece por primera vez' : count.changed ? 'cambió de situación' : 'ya no aparece';
		return `${since}, ${head}. El RFC de entonces ${what}.${apart}`;
	}
	const parts = [];
	if (count.new) parts.push(`${fmt(count.new)} aparece${count.new === 1 ? '' : 'n'} por primera vez`);
	if (count.changed) parts.push(`${fmt(count.changed)} cambi${count.changed === 1 ? 'ó' : 'aron'} de situación`);
	if (count.gone) parts.push(`${fmt(count.gone)} ya no aparece${count.gone === 1 ? '' : 'n'}`);
	return `${since}, ${head}. De los ${fmt(n)} RFC de entonces: ${join(parts)}.${apart}`;
}

/** The records of list 69-B whose presumption was published in one year, by their situation in the file. */
export type Cohort = { year: number; total: number; definitivo: number; favorable: number; desvirtuado: number; presunto: number };
/** Quartiles of the days from a presumption to its definitive, both in the DOF, and how many cases they count. */
export type Days = { n: number; p25: number; median: number; p75: number };
/** What the SAT's own file of 69-B says about the process, computed again at every build. */
export type Numbers69B = {
	/** Every year from the first presumption to the newest, by the year the presumption was published. */
	years: Cohort[];
	first: number;
	last: number;
	/** Whether the last year is still running at the data's date. */
	partial: boolean;
	/** Records whose presumption has no readable date: in no year. */
	undated: number;
	/** The last year counted as settled, and the sum of the years up to it. */
	settledBy: number;
	settled: Cohort;
	/** The last complete years, summed, with the days from presumption to definitive. */
	recent: { from: number; to: number; cohort: Cohort; days: Days };
	/** Records whose «desvirtuado» the DOF published since `recent.from`, whatever they are now, and the years of their presumptions. */
	rebutted: { n: number; first: number; last: number };
};

/**
 * A favorable ruling can come years after the presumption: in the file of 2026-10-31, a median of about
 * 3.3 years, and 5.6% of those for 2014 to 2018 after more than 7. So how presumptions end is read only in
 * whole years at least this many years before the data, and even there that share can still grow.
 */
export const SETTLED_AFTER = 7;
/** How many complete years make "the last years". */
export const RECENT_YEARS = 4;
/**
 * The last years end at the newest complete year with at most this share of its records still open (still
 * presunto, or definitive without a readable DOF date), so the days aren't read on the fast cases alone
 * early in a year. In the file of 2026-10-31, 2025 had 3.1% open.
 */
export const OPEN_LIMIT = 0.05;
/** Article 69-B of the Código Fiscal de la Federación came into force in 2014: no presumption is older. */
const FIRST_YEAR = 2014;

const STATUS: Record<string, keyof Omit<Cohort, 'year' | 'total'>> = {
	Definitivo: 'definitivo',
	'Sentencia favorable': 'favorable',
	Desvirtuado: 'desvirtuado',
	Presunto: 'presunto',
};
const PARTS = ['total', 'definitivo', 'favorable', 'desvirtuado', 'presunto'] as const;

// One date from a cell of the index: '' none, '?' unreadable, or two joined by a space (the earlier is the first).
const earliest = (cell: string) => (cell && cell !== '?' ? cell.split(' ').sort()[0] : '');
const single = (cell: string) => (cell && cell !== '?' && !cell.includes(' ') ? cell : '');
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

function quartiles(days: number[]): Days {
	const sorted = [...days].sort((a, b) => a - b);
	const n = sorted.length;
	if (!n) return { n: 0, p25: 0, median: 0, p75: 0 };
	const rank = (p: number) => sorted[Math.max(0, Math.ceil(p * n) - 1)];
	const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
	return { n, p25: rank(0.25), median: Math.round(median), p75: rank(0.75) };
}

// A real calendar date written YYYY-MM-DD: 2026-02-30 is not one.
const isDate = (text: string) =>
	/^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().slice(0, 10) === text;

/**
 * The numbers of 69-B from the index, at the data's date and with the date of the SAT's file (both YYYY-MM-DD).
 * Throws on what a refresh should not bring, so a bad file stops the build instead of reaching the page.
 */
export function numbers69B(index: Index, dataDate: string, fileDate: string): Numbers69B {
	for (const date of [dataDate, fileDate]) {
		if (!isDate(date)) throw new Error(`Una fecha de los datos del 69-B no es AAAA-MM-DD: «${date}»`);
	}
	const byYear = new Map<number, Cohort>();
	const days = new Map<number, number[]>();
	const open = new Map<number, number>();
	const rebuttals: { noticed: number; presumed: number }[] = [];
	const empty = (year: number): Cohort => ({ year, total: 0, definitivo: 0, favorable: 0, desvirtuado: 0, presunto: 0 });
	let undated = 0;
	for (const entries of Object.values(index)) {
		for (const [list, status, stages] of entries) {
			if (list !== '69-B') continue;
			if (!STATUS[status]) throw new Error(`Situación desconocida en el 69-B: «${status}»`);
			const stage = (name: string) => stages.find(([one]) => one === name);
			const presumed = stage('Presunto');
			const when = presumed && (earliest(presumed[2]) || earliest(presumed[1]));
			if (!when) {
				undated += 1;
				continue;
			}
			const year = Number(when.slice(0, 4));
			if (year < FIRST_YEAR) throw new Error(`Una presunción del 69-B fechada en ${year}, antes de ${FIRST_YEAR}`);
			if (when > fileDate) throw new Error(`Una presunción del 69-B fechada el ${when}, después del archivo (${fileDate})`);
			const cohort = byYear.get(year) ?? empty(year);
			byYear.set(year, cohort);
			cohort.total += 1;
			cohort[STATUS[status]] += 1;
			const rebuttal = stage('Desvirtuado');
			const noticed = rebuttal && earliest(rebuttal[2]);
			if (noticed) rebuttals.push({ noticed: Number(noticed.slice(0, 4)), presumed: year });
			const final = stage('Definitivo');
			const [from, to] = [single(presumed[2]), final ? single(final[2]) : ''];
			if (from && to && to >= from) days.set(year, [...(days.get(year) ?? []), daysBetween(from, to)]);
			if (status === 'Presunto' || (status === 'Definitivo' && !to)) open.set(year, (open.get(year) ?? 0) + 1);
		}
	}
	if (!byYear.size) throw new Error('El índice no trae ningún registro del 69-B con fecha de presunción');
	const dataYear = Number(dataDate.slice(0, 4));
	const yearEnd = dataDate.slice(5) === '12-31';
	const first = byYear.size ? Math.min(...byYear.keys()) : dataYear;
	const last = Math.max(dataYear, ...byYear.keys());
	const years = byYear.size ? Array.from({ length: last - first + 1 }, (_, i) => byYear.get(first + i) ?? empty(first + i)) : [];
	const sum = (from: number, to: number, label: number) => {
		const total = empty(label);
		for (const cohort of years.filter((one) => one.year >= from && one.year <= to)) {
			for (const key of PARTS) total[key] += cohort[key];
		}
		return total;
	};
	// Whole years that ended at least SETTLED_AFTER years before the data's date.
	const settledBy = dataYear - SETTLED_AFTER - (yearEnd ? 0 : 1);
	let to = yearEnd ? dataYear : dataYear - 1;
	const stillOpen = (year: number) => (open.get(year) ?? 0) > OPEN_LIMIT * (byYear.get(year)?.total ?? 0);
	while (to > first && stillOpen(to)) to -= 1;
	const from = to - RECENT_YEARS + 1;
	const presumed = rebuttals.filter((one) => one.noticed >= from).map((one) => one.presumed);
	const recentDays = [...days].filter(([year]) => year >= from && year <= to).flatMap(([, list]) => list);
	return {
		years,
		first,
		last,
		partial: !yearEnd || last > dataYear,
		undated,
		settledBy,
		settled: sum(first, settledBy, settledBy),
		recent: { from, to, cohort: sum(from, to, to), days: quartiles(recentDays) },
		rebutted: { n: presumed.length, first: presumed.length ? Math.min(...presumed) : 0, last: presumed.length ? Math.max(...presumed) : 0 },
	};
}

/** Parts of a whole as whole numbers that add up to 100, by the largest remainder; ties go to the earlier part. */
export function perHundred(parts: number[]): number[] {
	const total = parts.reduce((a, b) => a + b, 0);
	if (!total) return parts.map(() => 0);
	// Integer remainders, so equal ones compare equal.
	const shares = parts.map((part) => Math.floor((part * 100) / total));
	const order = parts.map((part, i) => [(part * 100) % total, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
	const missing = 100 - shares.reduce((a, b) => a + b, 0);
	for (let k = 0; k < missing; k++) shares[order[k][1]] += 1;
	return shares;
}
