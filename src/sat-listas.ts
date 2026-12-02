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

/** The SAT's page that publishes the three lists and their files. */
export const SAT_PAGE = 'https://www.sat.gob.mx/minisitio/DatosAbiertos/contribuyentes_publicados.html';

/** A stage of an entry: its name, and its dates on the SAT's page and in the DOF ('' none, '?' unreadable). */
export type Stage = [name: string, sat: string, dof: string];
/** One row of one list: the list, the status, and the stages that have a date. */
export type Entry = [list: string, status: string, stages: Stage[]];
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
		what: 'Contribuyentes que, según el SAT, emitieron facturas sin tener los activos, el personal o la capacidad para hacer lo que facturaban, o que no fueron localizados. Es la lista que muchos llaman de EFOS o «lista negra».',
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
};

const RFC = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
const TOKEN = /[A-Z0-9Ñ&.-]+/g;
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

/** The RFC in what a visitor pasted or uploaded: in order, once each, at most MAX; and what looks like a mistyped one. */
export function readRfcs(text: string): Read {
	const found = new Set<string>();
	const doubtful = new Set<string>();
	for (const raw of text.normalize('NFC').toUpperCase().match(TOKEN) ?? []) {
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

/** How current a list is: the date it states, or else its file's date (stamped in central Mexico's time). */
export function listDate(list: { stated: string | null; modified: string }): string {
	return list.stated ? `con información al ${dateText(list.stated)}` : `archivo del ${dateText(list.modified.slice(0, 10))}`;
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
		if (count.against) return 'El RFC aparece en alguna de las tres listas.';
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
	lists: { key: string; stated: string | null; modified: string }[],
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
			lines.push([result.rfc, RESULT.clear, '', '', '', dates, when, SAT_PAGE]);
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
				SAT_PAGE,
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
/** What happened to an RFC since that check. */
export type Change = 'new' | 'changed' | 'gone' | 'same';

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

/** For each RFC of the earlier check that was checked again, what happened to it since. */
export function compare(previous: Previous, results: Result[]): Map<string, Change> {
	const changes = new Map<string, Change>();
	for (const { rfc, entries } of results) {
		const was = previous.had.get(rfc);
		if (!was) continue;
		// Compared with repeats: an RFC can have two records with the same status in one list.
		const now = entries.map(([key, status]) => `${key}|${status}`).sort();
		const then = [...was].sort();
		if (!then.length && now.length) changes.set(rfc, 'new');
		else if (then.length && !now.length) changes.set(rfc, 'gone');
		else if (then.join('\n') === now.join('\n')) changes.set(rfc, 'same');
		else changes.set(rfc, 'changed');
	}
	return changes;
}

/**
 * One line on what changed since the earlier check: the lists the SAT updated, and the RFC that moved.
 * List 69 states no date of its own, so its date is its file's: a file fetched again with a new date reads as updated.
 */
export function changeText(
	previous: Previous,
	changes: Map<string, Change>,
	lists: { key: string; stated: string | null; modified: string }[],
): string {
	const fmt = (k: number) => k.toLocaleString('en-US');
	const join = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0]);
	const name = (keys: string[]) => `${keys.length === 1 ? 'la lista' : 'las listas'} ${join(keys)}`;
	const unknown = lists.filter((list) => !previous.lists[list.key]).map((list) => list.key);
	const updated = lists
		.filter((list) => previous.lists[list.key] && previous.lists[list.key] !== `${list.key}, ${listDate(list)}`)
		.map((list) => list.key);
	const since = previous.when ? `Desde tu revisión del ${previous.when}` : 'Desde tu revisión anterior';
	const steady = !updated.length && !unknown.length;
	const head = updated.length
		? `el SAT actualizó ${name(updated)}`
		: unknown.length
			? `no se sabe si el SAT actualizó ${name(unknown)}: tu archivo no trae su fecha`
			: 'las listas de esta página no han cambiado';
	const n = changes.size;
	if (!n) return `${since}, ${head}. Ninguno de los RFC de entonces se revisó esta vez.`;
	const count: Record<Change, number> = { new: 0, changed: 0, gone: 0, same: 0 };
	for (const change of changes.values()) count[change] += 1;
	if (count.same === n) {
		if (steady) return `${since}, ${head}, y ${n === 1 ? 'el RFC de entonces tampoco' : `ninguno de los ${fmt(n)} RFC cambió`}.`;
		return `${since}, ${head}. ${n === 1 ? 'El RFC de entonces no cambió' : `Ninguno de los ${fmt(n)} RFC de entonces cambió`}.`;
	}
	if (n === 1) {
		const what = count.new ? 'aparece por primera vez' : count.changed ? 'cambió de situación' : 'ya no aparece';
		return `${since}, ${head}. El RFC de entonces ${what}.`;
	}
	const parts = [];
	if (count.new) parts.push(`${fmt(count.new)} aparece${count.new === 1 ? '' : 'n'} por primera vez`);
	if (count.changed) parts.push(`${fmt(count.changed)} cambi${count.changed === 1 ? 'ó' : 'aron'} de situación`);
	if (count.gone) parts.push(`${fmt(count.gone)} ya no aparece${count.gone === 1 ? '' : 'n'}`);
	return `${since}, ${head}. De los ${fmt(n)} RFC de entonces: ${join(parts)}.`;
}
