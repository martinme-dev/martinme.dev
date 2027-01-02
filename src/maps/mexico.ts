import * as d3 from 'd3';
import { countScale, NO_DATA, rateScale } from '../map-colors';
import { areaNote, fold, mapData, mapReady, mapFailed, measureNote, placeAtInterpolated, placeSearch, showTooltip, setPressed, formatValue, textElement, OPENING } from '../cartogram-ui';
import { interpolateSelection, locateSelection, mapZoom, outlineSelection, zoomLimits } from '../map-zoom';
import { comparisonChart } from '../comparison-chart';
import { mapLinks, parseCountryMorph, writeCountryMorph } from '../map-links';
import * as topojson from 'topojson-client';
import { bordersByGroup, bounds, censusIndex, decodeArcs, densityPerKm2, polygonArea, ringsOf, stitch } from '../map-geometry';
import { fitPlane } from '../map-plane';
import { prepare, visiblePlaces, type Mesh, type Ring } from '../map-canvas';
import { unpack, type CountryMap, type PackedMap } from '../map-pack';
import mapUrl from '../assets/cartogram/mexico.packed.json?url';
import { cartogram as quality } from '../assets/cartogram/metrics.json';
import stateInfo from '../assets/cartogram/states.json';
import variables from '../assets/cartogram/variables.json';

type Municipio = CountryMap['objects']['municipios']['geometries'][number];
type Region = {
	id: string;
	name: string;
	state: string;
	population: number;
	density: number | null;
	indices: number[][];
	rings: Ring[];
	box: { a: number[]; b: number[] };
};
type Variable = (typeof variables.variables)[number];

const es = document.documentElement.lang === 'es';
const nation = es ? 'México' : 'Mexico';
const number = (n: number) => n.toLocaleString(es ? 'es-MX' : 'en-US');
const label = (v: Variable) => es ? v.label_es : v.label;
const ASPECT = 0.64;
const MORPH_MS = 1100;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const container = document.getElementById('map')!;
const base = document.getElementById('map-base') as HTMLCanvasElement;
const overlay = document.getElementById('map-overlay') as HTMLCanvasElement;
const tooltip = document.getElementById('tooltip')!;
const writeLinks = mapLinks('country');
const names: Record<string, { name: string }> = { ...stateInfo, '15': { name: 'Estado de México' } };

const stateColors = [
	'#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231',
	'#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#fabed4',
	'#469990', '#dcbeff', '#9A6324', '#fffac8', '#800000',
	'#aaffc3', '#808000', '#ffd8b1', '#000075', '#a9a9a9',
	'#e6beff', '#1abc9c', '#e74c3c', '#3498db', '#2ecc71',
	'#9b59b6', '#f39c12', '#1abc9c', '#e67e22', '#2980b9',
	'#27ae60', '#8e44ad'
];
const vars = new Map<string, Variable>(variables.variables.map((v) => [v.id, v]));
let idIndex: Map<string, number>;
const rateScales = new Map<string, d3.ScaleSequential<string>>(variables.variables.map((v) =>
	[v.id, rateScale(v.domain)]));
const munScale = countScale([500, 2000000]);
const stateScale = countScale([500000, 17000000]);
const densityScale = countScale([5, 15000]);
const morphSlider = document.getElementById('morph-slider') as HTMLInputElement;
const morphPct = document.getElementById('morph-pct') as HTMLOutputElement;

let t = 0; // 0 = normal geography, 1 = cartogram
let level: 'mun' | 'state' = 'mun';
let colorVar = 'population';
let timer: d3.Timer | null = null;
let hovered: Region | null = null;
let selected: Region | null = null;
let view: 'cartogram' | 'normal' = 'cartogram';
let manualStep = false;
let initialStep: number | null = null;
let zoomT = d3.zoomIdentity;
let land: Float64Array[], people: Float64Array[];
let municipios: Region[] = [];
let states: Region[] = [];
let meshes: Record<'mun' | 'state' | 'outline', Mesh>;
let width = 0;
let height = 0;

function region(p: Municipio['properties'], indices: number[][], areaM2: number): Region {
	return { ...p, density: densityPerKm2(p.population, areaM2), indices, rings: [], box: { a: [], b: [] } };
}

async function load() {
	const topo = unpack(await mapData<PackedMap>(mapUrl));
	const places = topo.objects.municipios.geometries;
	idIndex = censusIndex(variables.ids, places);
	land = decodeArcs(topo);
	people = decodeArcs(topo.cartogram, topo);
	const areaOf = (indices: number[][]) => polygonArea(indices.map((ids) => stitch(land, ids, Float64Array)));
	municipios = places.map((g) => {
		const indices = ringsOf(g);
		return region(g.properties, indices, areaOf(indices));
	});

	// A state uses the same border numbers in both views. Merge them once on land.
	const byState: Map<string, Municipio[]> = d3.group(places, (g: Municipio) => g.properties.state);
	// A loop, not a callback: a callback would keep the whole file in memory for as long as the page is open.
	for (const [code, geoms] of byState) {
		const indices = topojson.mergeArcs(topo, geoms).arcs.flat();
		states.push(region({
			id: code, state: code, name: names[code].name,
			population: d3.sum(geoms, (g: Municipio) => g.properties.population),
		}, indices, areaOf(indices)));
	}

	const borders = bordersByGroup(places, (g) => g.properties.state);
	const mesh = (indices: number[]): Mesh => ({ indices, screen: [] });
	meshes = { mun: mesh(borders.interior), state: mesh(borders.boundary), outline: mesh(borders.outline) };

	applyURL();
	syncSlider();
	layout();
	new ResizeObserver(() => {
		if (container.clientWidth === width) return;
		layout();
		if (selected) zoomTo(selected, 0);
	}).observe(container);
	renderLegend();
	renderSelection();
	mapReady();
	if (selected) zoomTo(selected, 0);
	else if (initialStep === null && view === 'cartogram' && !reducedMotion) morphTo(1, OPENING.hold, OPENING.change);
}

// Fit both maps to the canvas and convert every vertex to screen space once.
function layout() {
	width = container.clientWidth;
	height = Math.round(width * (width < 600 ? 0.85 : ASPECT)); // cartograms.css holds the same height while the map loads
	const dpr = window.devicePixelRatio || 1;
	for (const c of [base, overlay]) {
		c.width = Math.round(width * dpr);
		c.height = Math.round(height * dpr);
		c.style.height = `${height}px`;
		c.getContext('2d')!.setTransform(dpr, 0, 0, dpr, 0, 0);
	}
	const a = fitPlane(land, width, height);
	const b = fitPlane(people, width, height);
	for (const r of [...municipios, ...states]) {
		r.rings = r.indices.map((ids) => ({ a: a.ring(ids), b: b.ring(ids) }));
		r.box.a = bounds(r.rings.map((q) => q.a));
		r.box.b = bounds(r.rings.map((q) => q.b));
	}
	for (const m of Object.values(meshes)) {
		m.screen = m.indices.map((i) => ({ a: a.lines[i], b: b.lines[i] }));
	}
	zoom.resize(width, height);
	zoomT = d3.zoomIdentity;
	draw();
}

function valueOf(r: Region, id: string): number {
	return level === 'mun'
		? variables.municipios[id as keyof typeof variables.municipios][idIndex.get(r.id)!]
		: (variables.states as Record<string, Record<string, number>>)[r.id][id];
}

const format = (v: Variable, x: number) => formatValue(v, x, es);
const share = (r: Region) => {
	const fraction = r.population / quality.population;
	return fraction < 0.00001 ? '<0.001%' : (fraction * 100).toFixed(fraction < 0.001 ? 3 : 2) + '%';
};

const population = (r: Region) => `${number(r.population)} ${es ? 'habitantes' : 'people'}`;
const nationalShare = (r: Region) => `${share(r)} ${es ? 'del país' : 'of Mexico'}`;
const densityLabel = (r: Region) => r.density === null ? '' : `${number(Math.round(r.density))} ${es ? 'hab./km²' : 'people/km²'}`;

function syncSlider() {
	const pct = Math.round(t * 100);
	morphSlider.value = String(pct);
	morphPct.textContent = `${pct}%`;
}

function color(r: Region) {
	if (colorVar === 'state') return stateColors[(parseInt(r.state) - 1) % stateColors.length];
	if (colorVar === 'density') return r.density === null ? NO_DATA : densityScale(Math.max(5, r.density));
	if (vars.has(colorVar)) return rateScales.get(colorVar)!(valueOf(r, colorVar));
	return level === 'mun' ? munScale(Math.max(500, r.population)) : stateScale(Math.max(500000, r.population));
}

const currentFrame = () => ({ width, height, from: 'a', to: 'b', t, zoom: zoomT });

function draw() {
	const viewport = currentFrame();
	const { places, borders } = visiblePlaces(level === 'mun' ? municipios : states, viewport);
	const { ctx, trace, stroke } = prepare(base, viewport, borders);
	ctx.lineJoin = 'round';
	for (const r of places) {
		ctx.beginPath();
		for (const ring of r.rings) trace(ring, true);
		ctx.fillStyle = color(r);
		ctx.fill('evenodd');
	}
	const k = zoomT.k;
	if (level === 'mun') stroke(meshes.mun, 'rgba(0, 0, 0, 0.28)', 0.35 / Math.sqrt(k));
	stroke(meshes.state, 'rgba(255, 255, 255, 0.45)', (level === 'mun' ? 0.7 : 0.9) / k);
	stroke(meshes.outline, 'rgba(255, 255, 255, 0.6)', 0.9 / k);
	drawHover();
}

function drawHover() {
	const { ctx, trace } = prepare(overlay, currentFrame());
	if (selected) {
		ctx.beginPath();
		for (const ring of selected.rings) trace(ring, true);
		outlineSelection(ctx, zoomT.k);
	}
	if (hovered && hovered !== selected) {
		ctx.beginPath();
		for (const ring of hovered.rings) trace(ring, true);
		ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
		ctx.fill('evenodd');
		ctx.strokeStyle = '#fbbf24';
		ctx.lineWidth = 1.5 / zoomT.k;
		ctx.stroke();
	}
	if (selected && !timer) locateSelection(ctx, framing(selected, t).box, zoomT.k);
}

function morphTo(target: number, delay = 0, length = MORPH_MS) {
	timer?.stop();
	timer = null;
	manualStep = false;
	hovered = null;
	hideTooltip();
	const from = t;
	const focus = selected && zoomT.k > 1 ? framing(selected, target) : null;
	if (reducedMotion || from === target) {
		t = target;
		syncSlider();
		if (focus) zoom.focus(focus, 0);
		else draw();
		return;
	}
	const follow = zoom.follow(focus);
	const duration = length * Math.abs(target - from);
	timer = d3.timer((elapsed) => {
		const k = Math.min(1, elapsed / duration);
		const progress = d3.easeCubicInOut(k);
		const frame = follow?.(progress);
		if (frame?.transform) zoomT = frame.transform;
		t = from + (target - from) * (frame?.fraction ?? progress);
		syncSlider();
		draw();
		if (k === 1) {
			timer!.stop();
			timer = null;
		}
	}, delay);
}

function regionAt(sx: number, sy: number): Region | null {
	const [x, y] = zoomT.invert([sx, sy]);
	return placeAtInterpolated(
		level === 'mun' ? municipios : states, x, y, t,
		(r) => r.box.a, (r) => r.box.b,
		(r) => r.rings.map((ring) => ring.a), (r) => r.rings.map((ring) => ring.b),
	);
}

function hideTooltip() {
	tooltip.style.opacity = '0';
}

function onPointer(event: PointerEvent) {
	if (timer || !municipios.length || event.pointerType === 'touch') return;
	const rect = base.getBoundingClientRect();
	const found = regionAt(event.clientX - rect.left, event.clientY - rect.top);
	if (found === hovered) {
		if (found) showTooltip(tooltip, event);
		return;
	}
	hovered = found;
	drawHover();
	if (!found) return hideTooltip();
	const v = vars.get(colorVar);
	const extra = v
		? `${label(v)} ${format(v, valueOf(found, v.id))} · ${nation} ${format(v, v.national)}`
		: colorVar === 'density' ? densityLabel(found) : '';
	showTooltip(tooltip, event, [
		fullName(found), `${population(found)} · ${nationalShare(found)}`, extra,
	]);
}

const zoom = mapZoom(base, zoomLimits.country, reducedMotion, (transform) => {
	zoomT = transform;
	hovered = null;
	hideTooltip();
	draw();
});

function framing(r: Region, frac = t) {
	if (frac <= 0) return { box: r.box.a, rings: r.rings.map((ring) => ring.a) };
	if (frac >= 1) return { box: r.box.b, rings: r.rings.map((ring) => ring.b) };
	return interpolateSelection(r.rings.map((ring) => ring.a), r.rings.map((ring) => ring.b), frac);
}

function zoomTo(r: Region, duration = 750) {
	zoom.focus(framing(r, t), duration);
}

base.addEventListener('pointermove', onPointer);
base.addEventListener('click', (event) => {
	if (timer || !municipios.length) return;
	const rect = base.getBoundingClientRect();
	select(regionAt(event.clientX - rect.left, event.clientY - rect.top));
});
base.addEventListener('pointerleave', () => {
	hovered = null;
	drawHover();
	hideTooltip();
});

function renderLegend() {
	const legend = d3.select('#legend');
	legend.text(''); // everything, text included: the page sends a first legend to hold this space
	const v = vars.get(colorVar);
	measureNote(v, es);
	if (v) {
		const [lo, hi] = v.domain;
		const scale = rateScales.get(v.id)!;
		const stops = d3.range(0, 1.0001, 0.1).map((k) => scale(lo + (hi - lo) * k)).join(', ');
		const at = Math.max(0, Math.min(100, ((v.national - lo) / (hi - lo)) * 100));
		legend.append('div').attr('class', 'legend-item').text(`≤ ${format(v, lo)}`);
		legend.append('div').attr('class', 'legend-bar').style('background', `linear-gradient(to right, ${stops})`)
			.append('div').attr('class', 'legend-marker').style('left', `${at}%`).attr('title', nation);
		legend.append('div').attr('class', 'legend-item').text(`≥ ${format(v, hi)}`);
		legend.append('div').attr('class', 'legend-item').text(`${es ? 'Marca blanca · México' : 'White mark · Mexico'} ${format(v, v.national)}`);
		return;
	}
	if (colorVar === 'state') {
		legend.text(es
			? 'Cada color distingue un estado. Elige un lugar para ver su nombre.'
			: 'Colors distinguish states. Select a place to see its name.');
		return;
	}
	if (colorVar === 'density') {
		const stops = d3.range(0, 1.0001, 0.1).map((k) => densityScale(5 * Math.pow(15000 / 5, k))).join(', ');
		legend.append('div').attr('class', 'legend-item').text(`≤ ${number(5)} / km²`);
		legend.append('div').attr('class', 'legend-bar').style('background', `linear-gradient(to right, ${stops})`);
		legend.append('div').attr('class', 'legend-item').text(`≥ ${number(15000)} / km²`);
		return;
	}
	const [scale, steps] = level === 'mun'
		? [munScale, [1000, 10000, 50000, 200000, 500000, 2000000]]
		: [stateScale, [700000, 2000000, 5000000, 10000000, 17000000]];
	for (const v of steps) {
		const key = legend.append('div').attr('class', 'legend-item');
		key.append('span').attr('class', 'legend-swatch').style('background', scale(v));
		key.append('span').text(v >= 1000000 ? `${v / 1000000} M` : es ? `${v / 1000} mil` : `${v / 1000}K`);
	}
}

function setActive(ids: string[], activeId: string) {
	for (const id of ids) setPressed(document.getElementById(id)!, id === activeId);
}

function setView(next: 'cartogram' | 'normal') {
	view = next;
	renderSelection();
	setActive(['btn-cartogram', 'btn-normal'], next === 'cartogram' ? 'btn-cartogram' : 'btn-normal');
	syncURL();
}
document.getElementById('btn-cartogram')!.addEventListener('click', () => {
	manualStep = false;
	setView('cartogram');
	morphTo(1);
});
document.getElementById('btn-normal')!.addEventListener('click', () => {
	manualStep = false;
	setView('normal');
	morphTo(0);
});
morphSlider.addEventListener('input', () => {
	timer?.stop();
	timer = null;
	hovered = null;
	hideTooltip();
	const pct = Number(morphSlider.value);
	t = pct / 100;
	manualStep = pct > 0 && pct < 100;
	morphPct.textContent = `${pct}%`;
	const nextView: 'cartogram' | 'normal' = t < 0.5 ? 'normal' : 'cartogram';
	if (nextView !== view) {
		view = nextView;
		renderSelection();
		setActive(['btn-cartogram', 'btn-normal'], nextView === 'cartogram' ? 'btn-cartogram' : 'btn-normal');
	}
	if (selected && zoomT.k > 1) zoom.focus(framing(selected, t), 0);
	else draw();
});
morphSlider.addEventListener('change', syncURL);

function setLevel(next: 'mun' | 'state') {
	if (next === level) return;
	// A selected municipio becomes its state; a selected state can't become one municipio.
	selected = next === 'state' && selected ? states.find((s) => s.id === selected!.state) ?? null : null;
	level = next;
	updateControls();
	hovered = null;
	hideTooltip();
	renderLegend();
	renderSelection();
	if (selected && zoomT.k > 1) zoomTo(selected);
	else if (width) draw();
	syncURL();
}
document.getElementById('btn-mun')!.addEventListener('click', () => setLevel('mun'));
document.getElementById('btn-state')!.addEventListener('click', () => setLevel('state'));

const colorSelect = document.getElementById('color-select') as HTMLSelectElement;
colorSelect.addEventListener('change', () => {
	colorVar = colorSelect.value;
	renderLegend();
	renderSelection();
	draw();
	syncURL();
});

function select(r: Region | null) {
	selected = r;
	search.show(r);
	renderSelection();
	drawHover();
	syncURL();
}

function renderSelection() {
	const el = document.getElementById('selection')!;
	el.hidden = !selected;
	el.replaceChildren();
	if (!selected) return;
	const where = level === 'mun' ? `, ${names[selected.state].name}` : '';
	const v = vars.get(colorVar);
	const summary = v
		? population(selected)
		: colorVar === 'density' && selected.density !== null
			? `${population(selected)} · ${densityLabel(selected)}`
			: `${population(selected)} · ${nationalShare(selected)}`;
	el.append(textElement('strong', selected.name), where, textElement('div', summary));
	if (v) {
		const comparisons: [string, number][] = [[selected.name, valueOf(selected, v.id)]];
		if (level === 'mun') {
			const state = variables.states as Record<string, Record<string, number>>;
			comparisons.push([names[selected.state].name, state[selected.state][v.id]]);
		}
		comparisons.push([nation, v.national]);
		el.append(comparisonChart(label(v), comparisons, (n) => format(v, n), v.unit === '%'));
	}
	const errors: Record<string, number> = level === 'mun' ? quality.area_warnings_pct : quality.state_warnings_pct;
	const coverage: Record<string, number> = quality.covered_pct;
	if (view === 'cartogram') areaNote(el, errors[selected.id], { es, municipio: true,
		covered: level === 'mun' ? coverage[selected.id] : undefined });
}

function syncURL() {
	const size = manualStep
		? `${document.getElementById('morph-ends')!.textContent} ${Math.round(t * 100)}%`
		: document.querySelector('#size-label + .control-group .active')!.textContent;
	const scale = document.querySelector('#level-label + .control-group .active')!.textContent;
	base.setAttribute('aria-label', `${nation} · ${scale} · ${es ? 'Tamaño' : 'Size'} ${size} · Color ${colorSelect.selectedOptions[0].textContent}`);
	const p = new URLSearchParams();
	writeCountryMorph(p, view, t, manualStep);
	if (level === 'state') p.set('level', 'state');
	if (colorVar !== 'population') p.set('color', colorVar);
	if (selected) p.set('m', selected.id);
	writeLinks(p, selected?.id ?? null);
}

function updateControls() {
	setActive(['btn-cartogram', 'btn-normal'], view === 'cartogram' ? 'btn-cartogram' : 'btn-normal');
	setActive(['btn-mun', 'btn-state'], level === 'mun' ? 'btn-mun' : 'btn-state');
	search.show(selected);
	search.input.setAttribute('aria-label', level === 'mun'
		? es ? 'Buscar municipio por nombre o clave INEGI' : 'Find a municipio by name or census ID'
		: es ? 'Buscar estado por nombre o clave INEGI' : 'Find a state by name or ID');
}

function applyURL() {
	const p = new URLSearchParams(location.search);
	const parsed = parseCountryMorph(p);
	view = parsed.view;
	initialStep = parsed.t;
	manualStep = initialStep !== null && initialStep > 0 && initialStep < 1;
	level = p.get('level') === 'state' ? 'state' : 'mun';
	const c = p.get('color');
	if (c && (c === 'state' || c === 'density' || vars.has(c))) {
		colorVar = c;
		colorSelect.value = c;
	}
	const m = p.get('m');
	selected = (level === 'mun' ? municipios : states).find((r) => r.id === m) ?? null;
	// Open a shared selection or explicit step directly. A pending intro must never override a reader's choice.
	t = initialStep !== null ? initialStep : view === 'cartogram' && (selected || reducedMotion) ? 1 : 0;
	updateControls();
	syncURL();
}

const fullName = (r: Region) => level === 'state' ? r.name : `${r.name}, ${names[r.state].name}`;
const search = placeSearch<Region>((q) => {
	if (q.length < 2) return [];
	const places = level === 'mun' ? municipios : states;
	if (/^\d+$/.test(q)) return places.filter((r) => r.id === q);
	const query = q.replace(/,\s*/g, ' ');
	return places
		.map((r) => ({ r, key: fold(fullName(r)).replace(/,\s*/g, ' '), name: fold(r.name) }))
		.filter((x) => x.key.includes(query))
		.sort((a, b) => Number(b.name === q) - Number(a.name === q)
			|| Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)) || b.r.population - a.r.population)
		.slice(0, 8)
		.map((x) => x.r);
}, fullName, (r) => {
	if (!r) return select(null);
	if (timer) {
		timer.stop();
		timer = null;
		t = view === 'cartogram' ? 1 : 0;
		syncSlider();
		draw();
	}
	select(r);
	zoomTo(r);
});

load().catch(() => mapFailed(es
	? 'No se pudo cargar el mapa. Recarga la página o consulta las cifras abajo.'
	: 'The map could not load. Reload to try again, or read the census figures below.'));
