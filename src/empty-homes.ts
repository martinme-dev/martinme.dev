import { interpolateOranges, scaleSequential } from 'd3';
import summary from './assets/monterrey/empty-homes.json' with { type: 'json' };

// Shared by the empty-homes page and its link-preview image, so both always use the same colors.
// Tests: empty-homes.test.ts beside this file.
export type Tract = { id: string; mun: string; people: number | null; homes: number | null; empty: number | null };

export const NO_HOMES = 'rgba(255, 255, 255, 0.05)';
export const HATCH = 'url(#hatch)';

const [lo, hi] = summary.tracts.domain;
// One hue, dark at low shares and light at high ones (lightness rises steadily on the dark page).
export const color = scaleSequential((k: number) => interpolateOranges(0.85 - 0.75 * k)).domain([lo, hi]).clamp(true);

export const shareOf = (p: Tract) => (p.empty == null || !p.homes ? null : (100 * p.empty) / p.homes);
export const fill = (p: Tract) => (p.homes === 0 ? NO_HOMES : shareOf(p) == null ? HATCH : color(shareOf(p)!));

const count = (v: number) => v.toLocaleString('es-MX');
const percent = (v: number) => `${v.toLocaleString('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** The lines of a tract's tooltip, under its municipio's name. A count INEGI withholds is said, never filled in. */
export function describe(p: Tract): string[] {
	const where = `AGEB ${p.id.slice(9)} · localidad ${p.id.slice(5, 9)}`;
	if (p.homes === 0) return [where, 'Sin viviendas particulares'];
	const share = shareOf(p);
	const empty =
		p.empty == null
			? 'Deshabitadas: cifra reservada por el INEGI'
			: share == null
				? `${count(p.empty)} deshabitadas; el INEGI reserva el total de viviendas`
				: `${count(p.empty)} deshabitadas (${percent(share)})`;
	const homes = p.homes == null ? [] : [`${count(p.homes)} viviendas particulares`];
	const people = p.people == null ? [] : [`${count(p.people)} habitantes`];
	return [where, empty, [...homes, ...people].join(' · ')].filter(Boolean);
}
