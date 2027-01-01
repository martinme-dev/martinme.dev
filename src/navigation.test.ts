import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alternates, language, navigation, section } from './navigation.ts';

test('switching language works both ways and drops query strings from the sitemap', () => {
	for (const path of ['/projects/', '/cartogram/', '/cartogram/border/', '/monterrey/']) {
		const en = new URL(path, 'https://example.org');
		const es = new URL('es/', en);
		const links = alternates(new URL('?m=031#map', es));
		assert.deepEqual(links, alternates(en));
		assert.deepEqual(links.map(({ lang, url }) => [lang, url]),
			[['en', en.href], ['es', es.href], ['x-default', en.href]]);
		assert.equal(section(es.pathname), '/projects/es/');
		assert.equal(section(en.pathname), '/projects/');
	}
});

test('housing keeps its established Spanish address and default after adding English', () => {
	const es = new URL('https://example.org/monterrey/casas-deshabitadas/');
	const en = new URL('en/', es);
	const links = alternates(new URL('#porcentaje', en));
	assert.deepEqual(links, alternates(es));
	assert.deepEqual(links.map(({ lang, url }) => [lang, url]),
		[['en', en.href], ['es', es.href], ['x-default', es.href]]);
	assert.equal(language(en.pathname), 'en');
	assert.equal(section(en.pathname), '/projects/');
	assert.equal(section(es.pathname), '/projects/es/');
});

test('a Spanish-only page stays in Proyectos with no invented English counterpart', () => {
	for (const path of ['/licitaciones/', '/listas-sat/']) {
		assert.equal(language(path), 'es');
		assert.equal(section(path), '/projects/es/');
		assert.deepEqual(alternates(new URL(path, 'https://example.org')), []);
	}
	assert.equal(section('/'), '/');
	assert.equal(section('/404.html'), '/404.html');
});

test('the essay collection and the maps both live under Projects', () => {
	for (const path of ['/writings/', '/writings/how-i-work/', '/cartogram/', '/monterrey/']) {
		assert.equal(section(path), '/projects/');
	}
	for (const lang of ['en', 'es'] as const) {
		const links = navigation(lang);
		assert.equal(links.filter(link => link.href === section(lang === 'en' ? '/cartogram/' : '/cartogram/es/')).length, 1);
		assert.ok(!links.some(link => link.href === '/writings/'));
	}
});
