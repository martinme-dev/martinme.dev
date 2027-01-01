// Build time only. One schema drives the headings, the rows and the bilingual key.
import borders from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import country from './assets/cartogram/variables.json' with { type: 'json' };
import states from './assets/cartogram/states.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/variables.json' with { type: 'json' };
import housing from './assets/monterrey/empty-homes.topo.json' with { type: 'json' };
import { censusIndex } from './map-geometry.ts';
import { shareToTenth } from './housing-share.ts';

type Cell = string | number | null;
type Column = {
	key: string; es: string; en: string; unit: string; unitEs: string;
	field: string; denominator?: string | null;
};
type Table = { name: string; columns: Column[]; rows: Cell[][] };
type Measure = (typeof city.variables)[number] | (typeof country.variables)[number];

function cell(value: Cell) {
	if (value === undefined) throw new Error('Incomplete census row');
	if (value === null) return '';
	if (typeof value === 'number') {
		if (!Number.isFinite(value)) throw new Error('Nonfinite census value');
		return String(value);
	}
	if (!value.trim() || /^[=+@-]/.test(value.trimStart()) || /[\t\r\n]/.test(value)) {
		throw new Error('Unexpected text in census table');
	}
	return /[",]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

export function csv(header: string[], rows: Cell[][]) {
	if (new Set(header).size !== header.length || !header.length) throw new Error('Ambiguous columns');
	const lines = [header, ...rows].map((row) => {
		if (row.length !== header.length) throw new Error('Incomplete census row');
		return Array.from(row, cell).join(',');
	});
	return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function indicator(m: Measure): Column {
	return {
		key: m.id, es: m.description_es, en: m.description, unit: m.unit, unitEs: m.unit_es,
		field: m.numerator, denominator: m.denominator,
	};
}

const placeColumns: Column[] = [
	{ key: 'cvegeo', es: 'Clave geográfica del INEGI', en: 'INEGI geographic code', unit: 'text', unitEs: 'texto', field: 'CVEGEO' },
	{ key: 'estado', es: 'Entidad federativa (nombre corto)', en: 'State (short name)', unit: 'text', unitEs: 'texto', field: 'NOM_ENT' },
	{ key: 'municipio', es: 'Municipio', en: 'Municipio', unit: 'text', unitEs: 'texto', field: 'NOM_MUN' },
	{ key: 'habitantes', es: 'Población total', en: 'Population', unit: 'people', unitEs: 'personas', field: 'POBTOT' },
];

function stateName(id: string) {
	return states[id.slice(0, 2) as keyof typeof states].name;
}

// A change in the geometry's paint order must not move an indicator to another place.
function municipalities(): Table {
	const places = borders.objects.municipios.geometries;
	const rows = censusIndex(country.ids, places);
	const values: Record<string, number[]> = country.municipios;
	return {
		name: 'mexico-municipios-2020',
		// The geographic file preserves four accents absent from the ITER name column.
		columns: [...placeColumns.map((c) => c.key === 'municipio' ? { ...c, field: 'NOMGEO' } : c),
			...country.variables.map(indicator)],
		rows: places.map(({ properties: { id, name, population } }) => [
			id, stateName(id), name, population, ...country.variables.map(({ id: key }) => values[key][rows.get(id)!]),
		]),
	};
}

function tracts(): Table {
	const places = housing.objects.tracts.geometries;
	const rows = censusIndex(city.ids, places);
	const values: Record<string, (number | null)[]> = city.values;
	const names: Record<string, string> = city.municipios;
	const total = city.variables.find((v) => v.id === 'empty')!.denominator!;
	return {
		name: 'monterrey-ageb-2020',
		columns: [
			...placeColumns,
			{ key: 'viviendas_particulares', es: 'Todas las viviendas particulares', en: 'All private homes', unit: 'homes', unitEs: 'viviendas', field: total },
			{ key: 'deshabitadas', es: 'Viviendas particulares deshabitadas', en: 'Uninhabited private homes', unit: 'homes', unitEs: 'viviendas', field: 'VIVPAR_DES' },
			...city.variables.map(indicator),
		],
		rows: places.map(({ properties: p }) => {
			const i = rows.get(p.id)!;
			if (city.tract_municipio[i] !== p.mun || city.population[i] !== p.people) {
				throw new Error('Mismatched tract ' + p.id);
			}
			return [p.id, stateName(p.id), names[p.mun], p.people, p.homes, p.empty,
				...city.variables.map(({ id }) => id === 'empty' ? shareToTenth(p) : values[id][i])];
		}),
	};
}

export const tables = { country: municipalities(), city: tracts() };
export const dictionary = 'censo-2020-columnas';

export function downloads() {
	const files = Object.values(tables);
	const key = files.flatMap((file) => file.columns.map((c) =>
		[file.name + '.csv', c.key, c.es, c.unitEs, c.en, c.unit, c.field, c.denominator ?? null]));
	return [
		...files.map((file) => ({ name: file.name, body: csv(file.columns.map((c) => c.key), file.rows) })),
		{ name: dictionary, body: csv(['archivo', 'columna', 'descripcion', 'unidad', 'description', 'unit', 'campo_inegi', 'denominador_inegi'], key) },
	];
}
