import geography from './assets/cartogram/variables.json';
import city from './assets/monterrey-cartogram/metrics.json';
import homes from './assets/monterrey/empty-homes.json';
import contracts from './data/licitaciones.json';
import lists from './data/sat-listas.json';
import { border, housing, mexico, monterrey, sat, tenders, type Language } from './navigation';
import { MAX } from './sat-listas';

// The directory and llms.txt describe the same projects. Keep changes of date, coverage
// and scale with the data. The writing below explains what a reader can learn from it.
type Copy = Record<Language, string>;
export interface Project {
	pages: { es: string; en?: string } | { en: string; es?: string };
	example?: { suffix: string; label: Copy };
	title: Copy;
	description: Copy;
	image?: { src: string; width: number; height: number; alt?: Copy };
}

const count = (n: number) => n.toLocaleString('es-MX');
const { insights } = city;
const { metro } = homes;
const asOf = contracts.as_of.slice(0, 10);
const articles = lists.lists.map((list) => list.key).join(', ');
const indexed = count(Object.keys(lists.rfc).length);

export const lesson = {
	pages: border,
	title: { en: 'One border, two neighbors', es: 'Una frontera, dos vecinos' },
	description: {
		en: 'Move the border between Guadalupe and Juárez in Nuevo León. See how a population cartogram keeps two neighbors together.',
		es: 'Mueve la frontera entre Guadalupe y Juárez, Nuevo León. Descubre cómo un cartograma de población mantiene unidos a dos vecinos.',
	},
} satisfies Project;

export const maps: Project[] = [
	{
		pages: mexico,
		image: {
			src: '/mexico-stars.png', width: 1500, height: 993,
			alt: {
				en: 'A star marks Monterrey on a map of Mexico.',
				es: 'Una estrella señala Monterrey en el mapa de México.',
			},
		},
		example: {
			suffix: '?color=internet&m=19039',
			label: { en: 'See internet access in Monterrey', es: 'Ver acceso a internet en Monterrey' },
		},
		title: { en: 'Mexico by population', es: 'México por población' },
		description: {
			en: `Which is bigger, Chihuahua or Estado de México? Switch from land to people. Compare ${count(geography.ids.length)} municipios across ${geography.variables.length} census measures.`,
			es: `¿Cuál es más grande, Chihuahua o el Estado de México? Cambia de territorio a población. Compara ${count(geography.ids.length)} municipios con ${geography.variables.length} indicadores censales.`,
		},
	},
	{
		pages: monterrey,
		image: { src: '/monterrey.png', width: 1200, height: 630 },
		title: { en: 'Monterrey, by its people', es: 'Monterrey, por su gente' },
		description: {
			en: `In 2020, half the urban population lived on ${insights.half_people_land_pct}% of the land in the metro area’s urban census tracts. Explore all ${count(insights.tracts)} tracts by people or empty homes.`,
			es: `En 2020, la mitad de la población urbana vivía en el ${insights.half_people_land_pct}% del territorio de las AGEB urbanas de la zona metropolitana. Explora las ${count(insights.tracts)} áreas por habitantes o viviendas deshabitadas.`,
		},
	},
	{
		pages: housing,
		image: { src: '/monterrey/casas-deshabitadas.png', width: 1200, height: 630 },
		example: {
			suffix: '#municipios',
			label: { en: 'Compare the municipios', es: 'Compara los municipios' },
		},
		title: { en: 'Empty homes in Monterrey', es: 'Casas deshabitadas en Monterrey' },
		description: {
			en: `INEGI counted ${count(metro.empty)} uninhabited private homes across ${metro.municipios} municipios in 2020. Compare counts and percentages, or download the CSV. The census can’t tell us which homes were abandoned.`,
			es: `El INEGI contó ${count(metro.empty)} viviendas particulares deshabitadas en ${metro.municipios} municipios en 2020. Compara cantidades y porcentajes o descarga el CSV. El censo no dice cuáles estaban abandonadas.`,
		},
	},
];

export const tools: Project[] = [
	{
		pages: { es: tenders },
		title: { en: 'Public tenders in Mexico', es: 'Licitaciones públicas en México' },
		description: {
			en: `Search the ${count(contracts.items.length)} procedures open in Compras MX on ${asOf} by keyword, state or type. Confirm deadlines in the official notice.`,
			es: `Busca por palabra, estado o tipo entre los ${count(contracts.items.length)} procedimientos abiertos en Compras MX el ${asOf}. Confirma los plazos en el anuncio oficial.`,
		},
	},
	{
		pages: { es: sat },
		title: { en: 'Check tax IDs against SAT lists', es: 'Revisa RFC en las listas del SAT' },
		description: {
			en: `Check up to ${count(MAX)} Mexican tax IDs in your browser. The index covers ${indexed} RFC across the SAT lists (${articles}), including 49 Bis notices from the Diario Oficial de la Federación. Each list shows its date. No names are shown.`,
			es: `Revisa hasta ${count(MAX)} RFC en tu navegador. El índice reúne ${indexed} RFC de las listas del SAT (${articles}), incluidos los avisos del 49 Bis del Diario Oficial de la Federación. Cada lista indica su fecha. No se muestran nombres.`,
		},
	},
];

export const projectPages = [...maps, lesson, ...tools];
