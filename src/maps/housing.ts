import * as d3 from 'd3';
import * as topojson from 'topojson-client';
import topoUrl from '../assets/monterrey/empty-homes.topo.json?url';
import summary from '../assets/monterrey/empty-homes.json';
import { NO_HOMES, color, describe, fill, indexTracts, homesReadout, percent as pct, type Tract } from '../empty-homes';
import type { CensusFeature } from '../map-geometry';
import { mapData, showTooltip } from '../cartogram-ui';
import { copyLink, saveHousingView } from '../map-links';
import { wheelDelta, zoomGesture } from '../map-zoom';

const WIDTH = 1000;
const PAD = 10;
const [lo, hi] = summary.tracts.domain;
const names = new Map(summary.municipios.map((m) => [m.id, m.name]));
const es = document.documentElement.lang === 'es';
const lang = es ? 'es' : 'en';
const places = document.querySelector<HTMLFieldSetElement>('#places')!;
const municipio = document.querySelector<HTMLSelectElement>('#municipio')!;
const tract = document.querySelector<HTMLSelectElement>('#tract')!;
const copy = document.getElementById('copy-tract')!;
const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')!.href;

const svg = d3.select<SVGSVGElement, unknown>('#map-svg');
const layer = svg.select<SVGGElement>('.zoom-layer');
const labels = svg.select<SVGGElement>('.labels');
const tooltip = document.getElementById('tooltip')!;
const answer = document.getElementById('tract-answer')!;
const tractLink = document.getElementById('tract-link') as HTMLAnchorElement;
const cityPage = tractLink.getAttribute('href')!;
const map = document.getElementById('map')!;
const loading = document.getElementById('loading')!;
// People who ask their device for less motion get the same moves without the animation.
const ms = (n: number) => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : n);
let zoomT = d3.zoomIdentity;

function pointTo(event: MouseEvent, p: Tract) {
	showTooltip(tooltip, event, [names.get(p.mun)!, ...describe(p, lang)]);
}

function hideTooltip() {
	tooltip.style.opacity = '0';
	layer.select('.hover').attr('d', null);
}

function legend() {
	const el = d3.select('#legend');
	const stops = d3.range(0, 1.0001, 0.1).map((k) => color(lo + (hi - lo) * k)).join(', ');
	const at = ((summary.metro.share - lo) / (hi - lo)) * 100;
	const scale = el.append('div').attr('class', 'legend-item legend-scale');
	scale.append('span').text(`≤ ${pct(lo)}`);
	scale.append('div').attr('class', 'legend-bar').style('background', `linear-gradient(to right, ${stops})`)
		.append('div').attr('class', 'legend-marker').style('left', `${at}%`).attr('title', es ? 'Zona metropolitana' : 'Metro area');
	scale.append('span').text(`≥ ${pct(hi)}`);
	el.append('div').attr('class', 'legend-item').text(es ? 'Más claro, mayor porcentaje.' : 'Lighter means a larger share.');
	el.append('div').attr('class', 'legend-item').text((es ? 'Línea blanca · zona metropolitana ' : 'White line · metro area ') + pct(summary.metro.share));
	el.append('div').attr('class', 'legend-item')
		.html(`<svg class="legend-swatch" viewBox="0 0 14 14" aria-hidden="true"><rect width="14" height="14" fill="url(#hatch)"></rect></svg>${es ? 'No publicado' : 'Withheld'}`);
	el.append('div').attr('class', 'legend-item')
		.html(`<div class="legend-swatch" style="background:${NO_HOMES}"></div>${es ? 'Sin viviendas' : 'No homes'}`);
}

type HousingFile = typeof import('../assets/monterrey/empty-homes.topo.json');
type Feature = CensusFeature<Tract>;

async function load() {
	const topo = await mapData<HousingFile>(topoUrl);
	const tracts: { type: 'FeatureCollection'; features: Feature[] } = topojson.feature(topo, topo.objects.tracts);
	const byID = indexTracts(tracts.features);
	const byMun = d3.group(tracts.features, (f: Feature) => f.properties.mun);
	// INEGI's projection is in meters with y pointing north; flip it for the screen.
	const projection = d3.geoIdentity().reflectY(true);
	const [[, y0], [, y1]] = d3.geoPath(projection.fitWidth(WIDTH, tracts)).bounds(tracts);
	const height = Math.ceil(y1 - y0);
	projection.fitExtent([[PAD, PAD], [WIDTH - PAD, height - PAD]], tracts);
	const path = d3.geoPath(projection);
	svg.attr('viewBox', `0 0 ${WIDTH} ${height}`).attr('hidden', null); // shown before anything is measured

	layer.selectAll('path.tract').data(tracts.features).join('path')
		.attr('class', 'tract').attr('d', path).attr('fill', (f: Feature) => fill(f.properties));
	layer.append('path').attr('class', 'borders')
		.attr('d', path(topojson.mesh(topo, topo.objects.municipios)));
	layer.append('path').attr('class', 'hover');
	layer.append('path').attr('class', 'chosen shadow');
	layer.append('path').attr('class', 'chosen');

	// Each municipio's name sits where its homes are: the homes-weighted center of its tracts.
	const centers = d3.rollups(tracts.features, (fs: Feature[]) => {
		const w = d3.sum(fs, (f) => f.properties.homes ?? 0) || 1;
		return [d3.sum(fs, (f) => path.centroid(f)[0] * (f.properties.homes ?? 0)) / w,
			d3.sum(fs, (f) => path.centroid(f)[1] * (f.properties.homes ?? 0)) / w, w];
	}, (f: Feature) => f.properties.mun).sort((a, b) => b[1][2] - a[1][2]);
	const label = labels.selectAll('text').data(centers).join('text').attr('class', 'label').text(([id]) => names.get(id)!);
	// Biggest municipios first; a label that would overlap one already shown hides until you zoom in.
	const placeLabels = () => {
		label.attr('x', ([, c]) => zoomT.applyX(c[0])).attr('y', ([, c]) => zoomT.applyY(c[1])).attr('display', null);
		const shown: DOMRect[] = [];
		label.each(function (this: SVGTextElement) {
			const b = this.getBoundingClientRect();
			const gap = 4; // px of air between labels
			if (shown.some((s) => b.left < s.right + gap && b.right + gap > s.left && b.top < s.bottom && b.bottom > s.top)) {
				d3.select(this).attr('display', 'none');
			} else shown.push(b);
		});
	};
	// Labels live in viewBox units; keep them 11px on screen at any page width.
	const sizeLabels = () => {
		const unit = WIDTH / svg.node()!.getBoundingClientRect().width;
		labels.style('font-size', `${11 * unit}px`).style('stroke-width', `${3 * unit}px`);
		placeLabels();
	};
	sizeLabels();
	window.addEventListener('resize', sizeLabels);

	function inspect(event: MouseEvent) {
		const target = (event.target as Element).closest('path.tract');
		if (!target) return hideTooltip();
		const feature = d3.select(target).datum() as Feature;
		layer.select('.hover').attr('d', path(feature));
		pointTo(event, feature.properties);
		if (event.type === 'click') choose(feature.properties.mun, feature, 'tap');
	}
	layer.on('pointermove', (event: PointerEvent) => {
		if (event.pointerType !== 'touch') inspect(event);
	});
	layer.on('pointerleave', hideTooltip);
	layer.on('click', inspect);

	const zoom = d3.zoom<SVGSVGElement, unknown>()
		.scaleExtent([1, 30])
		.translateExtent([[0, 0], [WIDTH, height]])
		.wheelDelta(wheelDelta)
		.filter(zoomGesture)
		.duration(ms(250))
		.on('zoom', (event) => {
			zoomT = event.transform;
			layer.attr('transform', zoomT.toString());
			placeLabels();
			hideTooltip();
		});
	svg.call(zoom);
	const zoomBy = (factor: number) => svg.transition().duration(ms(250)).call(zoom.scaleBy, factor);
	// Group the native controls by municipio. The short code is only a label.
	const all = tract.options[0];
	function choices(m: string) {
		municipio.value = m;
		if (tract.dataset.m === m) return;
		const list: Feature[] = byMun.get(m) ?? [];
		const options = list.map(({ properties: { id } }) =>
			new Option(id.slice(9) + ' · loc. ' + id.slice(5, 9), id));
		tract.replaceChildren(all, ...options.sort((a, b) => a.text.localeCompare(b.text)));
		tract.disabled = !m;
		tract.dataset.m = m;
	}

	function choose(m: string, selected: Feature | null, source: 'tap' | 'picker' | 'address') {
		choices(m);
		const p = selected?.properties;
		tract.value = p?.id ?? '';
		const fragment = p ? '#ageb-' + p.id : m ? '#m-' + m : '#mapa';
		if (source !== 'address') saveHousingView(fragment);
		copy.dataset.fragment = fragment;
		answer.hidden = !m;
		const areas = selected ? [selected] : byMun.get(m) ?? [];
		const group = { type: 'FeatureCollection' as const, features: areas };
		layer.selectAll('.chosen').attr('d', selected ? path(selected) : null);
		let view = d3.zoomIdentity;
		if (m) {
			const row = summary.municipios.find((r) => r.id === m)!;
			document.getElementById('tract-name')!.textContent = p ? row.name + ' · ' + p.id : row.name;
			document.getElementById('tract-values')!.textContent = p
				? describe(p, lang).slice(1).join(' · ')
				: (es ? 'Municipio completo · deshabitadas ' : 'Whole municipio · empty homes ') + homesReadout(row.empty, row.homes, lang);
			tractLink.href = cityPage + (p ? '?tract=' + p.id : '?m=' + m);
			const [[x0, y0], [x1, y1]] = path.bounds(group);
			const k = Math.min(30, Math.max(1, 0.65 / Math.max((x1 - x0) / WIDTH, (y1 - y0) / height)));
			view = view.translate((WIDTH - k * (x0 + x1)) / 2, (height - k * (y0 + y1)) / 2).scale(k);
		}
		hideTooltip();
		svg.interrupt();
		if (source === 'picker' && ms(350)) svg.transition().duration(350).call(zoom.transform, view);
		else if (source !== 'tap') svg.call(zoom.transform, view);
		if (m && source === 'address') places.scrollIntoView({ block: 'start' });
		if (source === 'tap' && answer.getBoundingClientRect().top < 0) answer.scrollIntoView({ block: 'start' });
	}

	municipio.addEventListener('change', () => choose(municipio.value, null, 'picker'));
	tract.addEventListener('change', () => choose(municipio.value, byID.get(tract.value) ?? null, 'picker'));
	const reset = () => choose('', null, 'picker');
	copyLink(copy, () => canonical + copy.dataset.fragment);
	function restore() {
		const hash = location.hash;
		const area = hash.startsWith('#ageb-') && byID.get(hash.slice(6));
		if (area) choose(area.properties.mun, area, 'address');
		else if (hash.startsWith('#m-') && names.has(hash.slice(3))) choose(hash.slice(3), null, 'address');
		else if (hash === '#mapa' || !hash) choose('', null, 'address');
	}
	window.addEventListener('hashchange', restore);
	// A quarter of the map at a time. Buttons and arrow keys do what a drag does, for whoever can't drag.
	const panBy = (dx: number, dy: number) =>
		svg.transition().duration(ms(250)).call(zoom.translateBy, (dx * WIDTH) / 4 / zoomT.k, (dy * WIDTH) / 4 / zoomT.k);
	document.getElementById('zoom-in')!.addEventListener('click', () => zoomBy(1.8));
	document.getElementById('zoom-out')!.addEventListener('click', () => zoomBy(1 / 1.8));
	document.getElementById('zoom-reset')!.addEventListener('click', reset);
	const pan = document.getElementById('pan-controls')!;
	pan.addEventListener('click', (event) => {
		const [dx, dy] = ((event.target as HTMLElement).dataset.pan ?? '0,0').split(',').map(Number);
		panBy(dx, dy);
	});
	zoom.on('zoom.pan', () => { pan.hidden = zoomT.k <= 1; }); // nothing to move until the map is zoomed in
	const keys: Record<string, () => unknown> = {
		ArrowUp: () => panBy(0, 1), ArrowDown: () => panBy(0, -1), ArrowLeft: () => panBy(1, 0), ArrowRight: () => panBy(-1, 0),
		'+': () => zoomBy(1.8), '=': () => zoomBy(1.8), '-': () => zoomBy(1 / 1.8), '0': reset,
	};
	svg.on('keydown', (event: KeyboardEvent) => {
		if (!Object.hasOwn(keys, event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		keys[event.key]();
	});
	// A tooltip opened by a tap would otherwise stay where it was while the page moves on.
	window.addEventListener('scroll', hideTooltip, { passive: true });
	document.addEventListener('pointerdown', (event) => { if (!map.contains(event.target as Node)) hideTooltip(); });
	document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideTooltip(); });

	legend();
	places.disabled = false;
	restore();
	loading.hidden = true;
	document.getElementById('zoom-controls')!.hidden = false;
	document.getElementById('map-hint')!.hidden = false;
}

load().catch(() => {
	// The message's element is never removed, so a failure at any step can be said.
	svg.attr('hidden', '');
	map.classList.add('failed');
	loading.hidden = false;
	places.hidden = true;
	answer.hidden = true;
	loading.textContent = es
		? 'No se pudo cargar el mapa. Puedes recargar la página o consultar la tabla de municipios.'
		: 'The map could not load. You can reload the page or read the table below.';
});
