import { interpolateOranges, scaleSequential } from 'd3';
import summary from './assets/monterrey/empty-homes.json' with { type: 'json' };
import { shareOf, shareToTenth } from './housing-share.ts';
export { shareOf };

// Shared by the empty-homes page and its link-preview image, so both always use the same colors.
// Tests: empty-homes.test.ts beside this file.
export type Tract = { id: string; mun: string; people: number | null; homes: number | null; empty: number | null };

export const NO_HOMES = 'rgba(255, 255, 255, 0.05)';
export const HATCH = 'url(#hatch)';

const [lo, hi] = summary.tracts.domain;
// One hue, dark at low shares and light at high ones (lightness rises steadily on the dark page).
export const color = scaleSequential((k: number) => interpolateOranges(0.85 - 0.75 * k)).domain([lo, hi]).clamp(true);

export const fill = (p: Tract) => (p.homes === 0 ? NO_HOMES : shareOf(p) == null ? HATCH : color(shareOf(p)!));

// Rank from counts, before any rounding for display. Cross multiplying compares exact ratios
// at this census scale. A fixed tie break keeps changing the sort order reversible.
export function rankMunicipios<T extends { id: string; homes: number; empty: number }>(
	rows: readonly T[], by: 'count' | 'share',
): T[] {
	if (rows.some((m) => !Number.isSafeInteger(m.homes) || !Number.isSafeInteger(m.empty) ||
		m.homes <= 0 || m.empty < 0 || m.empty > m.homes)) {
		throw new Error('Each municipio needs a valid housing total and uninhabited count');
	}
	return rows.toSorted((a, b) => {
		const difference = by === 'count' ? b.empty - a.empty : b.empty * a.homes - a.empty * b.homes;
		return difference || a.id.localeCompare(b.id);
	});
}

// Municipal figures include the countryside and counts withheld at tract level.
// Validate the published rows once. Neither the table nor its CSV adds up urban tracts.
type Census = Pick<typeof summary, 'municipios' | 'metro'>;

export function housingTable({ municipios, metro }: Census) {
	const ranks = new Map(rankMunicipios(municipios, 'share').map((m, i) => [m.id, i]));
	if (ranks.size !== municipios.length || municipios.length !== metro.municipios ||
		municipios.reduce((n, m) => n + m.homes, 0) !== metro.homes ||
		municipios.reduce((n, m) => n + m.empty, 0) !== metro.empty) {
		throw new Error('Municipio rows must match the metro totals exactly');
	}
	return rankMunicipios(municipios, 'count').map((m) => {
		if (!/^\d{3}$/.test(m.id) || !/^\p{L}/u.test(m.name) || m.share !== shareToTenth(m)) {
			throw new Error('Check municipio ID, name and percentage for ' + m.id);
		}
		return { ...m, shareRank: ranks.get(m.id)! };
	});
}

export function municipioCSV(data: Census) {
	const rows = housingTable(data).map((m) => {
		const name = /[",\r\n]/.test(m.name) ? '"' + m.name.replaceAll('"', '""') + '"' : m.name;
		return ['19' + m.id, name, m.homes, m.empty, m.share.toFixed(1)].join(',');
	});
	return '\uFEFFcvegeo,municipio,viviendas_particulares,deshabitadas,porcentaje_deshabitadas\r\n' + rows.join('\r\n') + '\r\n';
}

export const count = (v: number) => v.toLocaleString('es-MX');
export const percent = (v: number) => `${v.toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** The cartogram colors use rounded rates. Read out the original counts to avoid rounding twice. */
export function homesReadout(empty: number | null, homes: number | null, lang: 'es' | 'en'): string {
	const es = lang === 'es';
	if (homes === 0) return es ? 'sin viviendas particulares' : 'no private homes';
	if (empty === null) return es ? 'cifra reservada por el INEGI' : 'count withheld by INEGI';
	if (homes === null) return es ? `${count(empty)} deshabitadas, total reservado` : `${count(empty)} empty, total withheld`;
	return `${percent(shareToTenth({ empty, homes })!)} (${count(empty)} ${es ? 'de' : 'of'} ${count(homes)})`;
}

// Short codes can repeat. A full ID must point to exactly one published urban area.
export function indexTracts<T extends { properties: Tract }>(features: T[]) {
	const areas = new Map<string, T>();
	const municipios = new Set(summary.municipios.map((m) => m.id));
	const valid = (v: number | null) => v === null || (Number.isSafeInteger(v) && v >= 0);
	for (const f of features) {
		const { id, mun, homes, people, empty } = f.properties;
		if (!/^19\d{10}[\dA-Z]$/.test(id) || !municipios.has(mun) || id.slice(2, 5) !== mun ||
			areas.has(id) || ![homes, people, empty].every(valid) ||
			(empty !== null && homes !== null && empty > homes)) {
			throw new Error('Invalid housing record for ' + id);
		}
		areas.set(id, f);
	}
	if (areas.size !== summary.tracts.count) throw new Error('Incomplete set of urban tracts');
	return areas;
}

/** The lines of a tract's tooltip, under its municipio's name. A count INEGI withholds is said, never filled in. */
export function describe(p: Tract, lang: 'es' | 'en' = 'es'): string[] {
	const es = lang === 'es';
	const where = `AGEB ${p.id.slice(9)} · ${es ? 'localidad' : 'locality'} ${p.id.slice(5, 9)}`;
	if (p.homes === 0) return [where, es ? 'Sin viviendas particulares' : 'No private homes'];
	const share = shareOf(p);
	const missing = es ? 'Deshabitadas: cifra reservada por el INEGI' : 'Empty homes: count withheld by INEGI';
	const unit = es ? p.empty === 1 ? 'deshabitada' : 'deshabitadas' : 'empty';
	const total = es ? 'el INEGI reserva el total de viviendas' : 'total withheld by INEGI';
	const empty = p.empty == null ? missing : `${count(p.empty)} ${unit}` + (share == null ? '; ' + total : ` (${percent(share)})`);
	const homes = es ? p.homes === 1 ? 'vivienda particular' : 'viviendas particulares' : p.homes === 1 ? 'private home' : 'private homes';
	const people = es ? p.people === 1 ? 'habitante' : 'habitantes' : p.people === 1 ? 'resident' : 'residents';
	const facts = [
		p.homes == null ? '' : `${count(p.homes)} ${homes}`,
		p.people == null ? '' : `${count(p.people)} ${people}`,
	].filter(Boolean);
	return [where, empty, facts.join(' · ')].filter(Boolean);
}
