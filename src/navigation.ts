export type Language = 'en' | 'es';

// Only group addresses that really show the same thing in both languages.
export const directory = { en: '/projects/', es: '/projects/es/' };
export const monterrey = { en: '/monterrey/', es: '/monterrey/es/' };
export const mexico = { en: '/cartogram/', es: '/cartogram/es/' };
export const border = { en: '/cartogram/border/', es: '/cartogram/border/es/' };
export const housing = { es: '/monterrey/casas-deshabitadas/', en: '/monterrey/casas-deshabitadas/en/' };
export const tenders = '/licitaciones/';
export const sat = '/listas-sat/';

const paired = [directory, mexico, monterrey, housing, border];
const spanish = new Set([tenders, sat, ...paired.map((p) => p.es)]);
const projects = new Set([...spanish, ...paired.map((p) => p.en)]);

export function language(path: string): Language {
	return spanish.has(path) ? 'es' : 'en';
}

export function navigation(lang: Language) {
	return [
		{ href: directory[lang], label: lang === 'es' ? 'Proyectos' : 'Projects', lang },
		{ href: '/rules/', label: 'Rules', lang: 'en' },
		{ href: '/about/', label: 'About', lang: 'en' },
	];
}

export function section(path: string) {
	if (projects.has(path) || path.startsWith('/writings/')) return directory[language(path)];
	return path;
}

// Both the HTML head and the XML sitemap consume these exact links.
export function alternates(url: URL) {
	const pair = paired.find(({ en, es }) => url.pathname === en || url.pathname === es);
	if (!pair) return [];
	return [
		{ lang: 'en', url: new URL(pair.en, url).href },
		{ lang: 'es', url: new URL(pair.es, url).href },
		{ lang: 'x-default', url: new URL(pair === housing ? pair.es : pair.en, url).href },
	];
}
