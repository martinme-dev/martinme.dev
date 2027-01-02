import * as d3 from 'd3';
import { countScale, NO_DATA, rateScale } from '../map-colors';
import { areaNote, findTracts, fold, mapData, mapReady, mapFailed, measureNote, placeAtInterpolated, placeSearch, showTooltip, setPressed, formatValue, textElement, OPENING } from '../cartogram-ui';
import { interpolateBoxes, interpolateSelection, locateSelection, mapZoom, nextSegment, outlineSelection, zoomLimits } from '../map-zoom';
import { mapLinks, parseCityMorph, writeCityMorph } from '../map-links';
import { homesReadout } from '../empty-homes';
import { bordersByGroup, bounds, censusIndex, decodeArcs, project, ringsOf, stitch, terrainPoints, polygonArea } from '../map-geometry';
import { fitPlane } from '../map-plane';
import { prepare, visiblePlaces, type Mesh, type Ring } from '../map-canvas';
import { decodeLine, referenceLayers, type References } from './references';
import topoUrl from '../assets/monterrey-cartogram/monterrey.topo.json?url';
import basemapUrl from '../assets/monterrey-cartogram/basemap.json?url';
import terrainUrl from '../assets/monterrey-cartogram/terrain.webp?url';
import { shapes as quality } from '../assets/monterrey-cartogram/metrics.json';
import variables from '../assets/monterrey-cartogram/variables.json';

type CityFile = typeof import('../assets/monterrey-cartogram/monterrey.topo.json');
type Tract = {
	index: number;
	id: string;
	code: string;
	municipio: string;
	population: number;
	indices: number[][];
	screen: Ring[];
	box: Record<string, number[]>;
	areaKm2: number;
};
type Variable = (typeof variables.variables)[number];

const MORPH_MS = 1200;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const container = document.getElementById('map')!;
const S = JSON.parse(container.dataset.strings!);
const es = S.lang === 'es';
type Counts = [number | null, number | null];
const homes: { tracts: Counts[]; municipios: Record<string, Counts> } = JSON.parse(container.dataset.homes!);
const vacancy = (counts: Counts) => homesReadout(...counts, S.lang);
const base = document.getElementById('map-base') as HTMLCanvasElement;
const overlay = document.getElementById('map-overlay') as HTMLCanvasElement;
const terrainCanvas = document.getElementById('map-terrain') as HTMLCanvasElement;
const tooltip = document.getElementById('tooltip')!;
const writeLinks = mapLinks('city');
const vars = new Map<string, Variable>(variables.variables.map((v) => [v.id, v]));
const munNames = variables.municipios as Record<string, string>;
const munCodes = Object.keys(munNames);
const munColor = d3.scaleOrdinal<string, string>(munCodes, d3.quantize((k) => d3.interpolateSinebow(k * 0.9), munCodes.length));
const rateScales = new Map(variables.variables.map((v) =>
	[v.id, rateScale(v.domain)]));
const densityScale = countScale([500, 30000]);
const morphSlider = document.getElementById('morph-slider') as HTMLInputElement;
const morphEnds = document.getElementById('morph-ends')!;
const morphPct = document.getElementById('morph-pct') as HTMLOutputElement;
const num = (n: number) => n.toLocaleString(S.locale);
const labelOf = (v: Variable) => (es ? v.label_es : v.label);

let shapeNames: string[] = ['land'];
let from = 'land';
let to = 'land';
let t = 1;
let colorVar = 'empty';
let tracts: Tract[] = [];
let arcs: Record<string, Float64Array[]>;
let lines: Record<'tract' | 'municipio' | 'outline', Mesh>;
let hovered: Tract | null = null;
let selected: Tract | null = null;
let selectedMun: string | null = null;
let timer: d3.Timer | null = null;
let width = 0;
let height = 0;
let zoomT = d3.zoomIdentity;
let targetShape = 'people';
let manualStep = false;
let restoredStep = false;
let fits: Record<string, d3.GeoIdentityTransform> = {};

// City references (terrain, rivers, avenues, places, names), moved into every shape by the same warp
// as the tracts: see scripts/cartogram/basemap.py. They load after the tracts and never block them.
type RefLine = { kind: 'river' | 'avenue'; name: string; coords: Record<string, number[][][]>; screen: Ring[]; spots: [number, number][] };
type RefPoint = { kind: string; id?: string; label: string; rank: number; coords: Record<string, number[]>; screen: Record<string, number[]> };
let refLines: RefLine[] = [];
let refPoints: RefPoint[] = [];
let terrainShapes = new Set<string>();
let showDetails = true;
let mesh: { data: Record<string, Float64Array>; uv: Float32Array; index: Uint32Array } | null = null;
let terrain: { gl: WebGLRenderingContext; buffers: Record<string, WebGLBuffer>; attrib: Record<string, number>; uniform: Record<string, WebGLUniformLocation | null> } | null = null;
const terrainImage = new Image();
terrainImage.decoding = 'async';
terrainImage.src = terrainUrl;

async function load() {
	const basemapLoad = mapData<References>(basemapUrl).catch(() => null);
	const topo = await mapData<CityFile>(topoUrl);
	arcs = { land: decodeArcs(topo) };
	for (const [name, s] of Object.entries(topo.shapes)) arcs[name] = decodeArcs(s, topo);
	shapeNames = Object.keys(arcs);
	const geoms = topo.objects.tracts.geometries;
	const rows = censusIndex(variables.ids, geoms);
	tracts = geoms.map((g) => {
		const index = rows.get(g.properties.id)!;
		const rings = ringsOf(g);
		return {
			index,
			id: g.properties.id,
			code: variables.tract_code[index],
			municipio: variables.tract_municipio[index],
			population: variables.population[index],
			indices: rings,
			screen: [],
			box: {},
			areaKm2: polygonArea(rings.map((ids) => stitch(arcs.land, ids, Float64Array))) / 1e6,
		};
	});
	const borders = bordersByGroup(geoms, (g) => variables.tract_municipio[rows.get(g.properties.id)!]);
	const linesFor = (indices: number[]): Mesh => ({ indices, screen: [] });
	lines = {
		tract: linesFor(borders.interior), municipio: linesFor(borders.boundary), outline: linesFor(borders.outline),
	};

	applyURL();
	layout();
	new ResizeObserver(() => {
		if (container.clientWidth === width) return;
		layout();
		zoomToSelection(0);
	}).observe(container);
	if (restoredStep) {
		setActiveShape(targetShape);
		syncSlider();
		draw();
	} else if (targetShape === 'land' || selected || selectedMun || reducedMotion) showShape(targetShape);
	else morphTo(targetShape, OPENING.hold, OPENING.change);
	renderLegend();
	renderSelection();
	syncURL();
	mapReady();
	if (selected || selectedMun) zoomToSelection(0);

	const basemap = await basemapLoad;
	if (!basemap) {
		detailsButton.disabled = true;
		detailsButton.setAttribute('aria-pressed', 'false');
		return;
	}
	setupBasemap(basemap);
	projectBasemap();
	draw();
	if (document.fonts.status === 'loading') document.fonts.ready.then(draw);
	if (terrainImage.complete && terrainImage.naturalWidth) startTerrain();
	else terrainImage.addEventListener('load', startTerrain, { once: true });
}

function layout() {
	width = container.clientWidth;
	// cartograms.css holds the same height while the map loads.
	height = Math.round(Math.min(width * (width < 600 ? 1.0 : 0.72), Math.max(320, window.innerHeight * 0.85)));
	const dpr = window.devicePixelRatio || 1;
	for (const c of [base, overlay, terrainCanvas]) {
		c.width = Math.round(width * dpr);
		c.height = Math.round(height * dpr);
		c.style.height = `${height}px`;
	}
	const planes = Object.fromEntries(shapeNames.map((s) => [s, fitPlane(arcs[s], width, height)]));
	fits = Object.fromEntries(shapeNames.map((s) => [s, planes[s].fit]));
	for (const tr of tracts) {
		tr.screen = tr.indices.map((ids) => Object.fromEntries(shapeNames.map((s) => [s, planes[s].ring(ids)])));
		tr.box = Object.fromEntries(shapeNames.map((s) => [s, bounds(tr.screen.map((r) => r[s]))]));
	}
	for (const l of Object.values(lines)) {
		l.screen = l.indices.map((i) => Object.fromEntries(shapeNames.map((s) => [s, planes[s].lines[i]])));
	}
	zoom.resize(width, height);
	zoomT = d3.zoomIdentity;
	projectBasemap();
	draw();
}

function setupBasemap(basemap: References) {
	const layers = referenceLayers(basemap, shapeNames);
	const paths = (items: References['avenues'], kind: RefLine['kind']): RefLine[] => items.map(({ name, lines }) => ({
		kind, name, screen: [], spots: [],
		coords: Object.fromEntries(layers.map((s) => [s, lines[s].map((r) => decodeLine(r, basemap.scales[s]))])),
	}));
	refLines = [...paths(basemap.avenues, 'avenue'), ...paths(basemap.rivers, 'river')];
	const population: Map<string, number> = d3.rollup(tracts, (list: Tract[]) => d3.sum(list, (tr: Tract) => tr.population), (tr: Tract) => tr.municipio);
	const coords = (p: Record<(typeof layers)[number], number[]>) => Object.fromEntries(layers.map((s) => [s, p[s]]));
	refPoints = [
		...Object.entries(basemap.municipios).map(([id, p]) => ({
			kind: 'municipio', id, label: p.label, rank: population.get(id) ?? 0, coords: coords(p), screen: {},
		})),
		...basemap.places.map((p) => ({ kind: p.kind, label: es ? p.es : p.en, rank: 0, coords: coords(p), screen: {} })),
	];
	terrainShapes = new Set(basemap.terrain_shapes);
	// The terrain mesh: every tract vertex, in topology order so each shape lines up, plus the anchors.
	const data = Object.fromEntries(layers.map((s) =>
		[s, terrainPoints(arcs[s], basemap.anchors[s], basemap.scales[s])]));
	const n = data.land.length / 2;
	const [fx0, fy0, fx1, fy1] = basemap.frame;
	const uv = new Float32Array(2 * n);
	for (let i = 0; i < n; i++) {
		uv[2 * i] = (data.land[2 * i] - fx0) / (fx1 - fx0);
		uv[2 * i + 1] = (fy1 - data.land[2 * i + 1]) / (fy1 - fy0);
	}
	mesh = { data, uv, index: new d3.Delaunay(data.land).triangles };
}

const lengthOf = (a: Float32Array) => {
	let d = 0;
	for (let i = 2; i < a.length; i += 2) d += Math.hypot(a[i] - a[i - 2], a[i + 1] - a[i - 1]);
	return d;
};
const indexAt = (a: Float32Array, f: number) => {
	const goal = f * lengthOf(a);
	for (let i = 2, d = 0; i < a.length; i += 2) {
		d += Math.hypot(a[i] - a[i - 2], a[i + 1] - a[i - 1]);
		if (d >= goal) return i / 2;
	}
	return a.length / 2 - 1;
};

function projectBasemap() {
	if (!refPoints.length || !fits.land) return;
	for (const l of refLines) {
		l.screen = l.coords.land.map((_, k) => Object.fromEntries(shapeNames.map((s) => [s, project(fits[s], l.coords[s][k])])));
		// Label spots: the middle of the longest piece, then a quarter in from either end.
		const longest = d3.maxIndex(l.screen, (r) => lengthOf(r.land));
		l.spots = [0.5, 0.25, 0.75].map((f) => [longest, indexAt(l.screen[longest].land, f)]);
	}
	for (const p of refPoints) p.screen = Object.fromEntries(shapeNames.map((s) => [s, fits[s](p.coords[s] as [number, number])!]));
	if (terrain) uploadMesh();
}

function startTerrain() {
	if (!mesh || terrain) return;
	const gl = terrainCanvas.getContext('webgl', { premultipliedAlpha: true, antialias: true, depth: false });
	if (!gl || !gl.getExtension('OES_element_index_uint')) return;
	const program = gl.createProgram()!;
	const attach = (type: number, source: string) => {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	};
	attach(gl.VERTEX_SHADER, `
		attribute vec2 a; attribute vec2 b; attribute vec2 uv;
		uniform float t; uniform vec3 zoom; uniform vec2 size;
		varying vec2 v;
		void main() {
			vec2 p = mix(a, b, t) * zoom.x + zoom.yz;
			gl_Position = vec4(p.x / size.x * 2.0 - 1.0, 1.0 - p.y / size.y * 2.0, 0.0, 1.0);
			v = uv;
		}`);
	attach(gl.FRAGMENT_SHADER, `
		precision mediump float;
		uniform sampler2D image; uniform float alpha;
		varying vec2 v;
		void main() {
			vec2 edge = min(v, 1.0 - v);
			float a = alpha * smoothstep(0.0, 0.05, min(edge.x, edge.y));
			gl_FragColor = vec4(texture2D(image, v).rgb * a, a);
		}`);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
	gl.useProgram(program);
	const attrib = Object.fromEntries(['a', 'b', 'uv'].map((name) => [name, gl.getAttribLocation(program, name)]));
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, mesh.uv, gl.STATIC_DRAW);
	gl.vertexAttribPointer(attrib.uv, 2, gl.FLOAT, false, 0, 0);
	for (const name of ['a', 'b', 'uv']) gl.enableVertexAttribArray(attrib[name]);
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.STATIC_DRAW);
	gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, terrainImage);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	const uniform = Object.fromEntries(['t', 'zoom', 'size', 'alpha'].map((name) => [name, gl.getUniformLocation(program, name)]));
	const buffers = Object.fromEntries(shapeNames.map((s) => [s, gl.createBuffer()!]));
	terrain = { gl, buffers, attrib, uniform };
	uploadMesh();
	draw();
}

function uploadMesh() {
	const { gl, buffers } = terrain!;
	for (const s of shapeNames) {
		const source = mesh!.data[s];
		const out = new Float32Array(source.length);
		for (let i = 0; i < source.length; i += 2) {
			const [x, y] = fits[s]([source[i], source[i + 1]])!;
			out[i] = x;
			out[i + 1] = y;
		}
		gl.bindBuffer(gl.ARRAY_BUFFER, buffers[s]);
		gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW);
	}
}

function drawTerrain() {
	if (!terrain) return;
	const { gl, buffers, attrib, uniform } = terrain;
	gl.viewport(0, 0, terrainCanvas.width, terrainCanvas.height);
	gl.clearColor(0, 0, 0, 0);
	gl.clear(gl.COLOR_BUFFER_BIT);
	// Terrain only in the shapes whose warp passes its fold gate; it fades while morphing to or from the others.
	const alpha = showDetails ? (terrainShapes.has(from) ? 1 - t : 0) + (terrainShapes.has(to) ? t : 0) : 0;
	if (alpha <= 0) return;
	gl.bindBuffer(gl.ARRAY_BUFFER, buffers[from]);
	gl.vertexAttribPointer(attrib.a, 2, gl.FLOAT, false, 0, 0);
	gl.bindBuffer(gl.ARRAY_BUFFER, buffers[to]);
	gl.vertexAttribPointer(attrib.b, 2, gl.FLOAT, false, 0, 0);
	gl.uniform1f(uniform.t, t);
	gl.uniform3f(uniform.zoom, zoomT.k, zoomT.x, zoomT.y);
	gl.uniform2f(uniform.size, width, height);
	gl.uniform1f(uniform.alpha, alpha);
	gl.drawElements(gl.TRIANGLES, mesh!.index.length, gl.UNSIGNED_INT, 0);
}

const valueOf = (tr: Tract, id: string) => (variables.values as Record<string, (number | null)[]>)[id][tr.index];
const munValue = (m: string, id: string) => (variables.municipio_values as Record<string, Record<string, number | null>>)[id][m];
const format = (v: Variable, x: number) => formatValue(v, x, es);

function color(tr: Tract) {
	if (colorVar === 'municipio') return munColor(tr.municipio);
	if (colorVar === 'density') return tr.population ? densityScale(Math.max(500, tr.population / tr.areaKm2)) : NO_DATA;
	const v = valueOf(tr, colorVar);
	return v === null || v === undefined ? NO_DATA : rateScales.get(colorVar)!(v);
}

const currentFrame = () => ({ width, height, from, to, t, zoom: zoomT });

function draw() {
	drawTerrain();
	const viewport = currentFrame();
	const { places, borders } = visiblePlaces(tracts, viewport);
	const drawing = prepare(base, viewport, borders);
	const { ctx, trace, stroke } = drawing;
	ctx.lineJoin = 'round';
	const k = zoomT.k;
	stroke(lines.outline, 'rgba(6, 8, 12, 0.5)', 3.5 / k);
	for (const tr of places) {
		ctx.beginPath();
		for (const ring of tr.screen) trace(ring, true);
		ctx.fillStyle = color(tr);
		ctx.fill('evenodd');
	}
	stroke(lines.tract, 'rgba(0, 0, 0, 0.3)', 0.3 / Math.sqrt(k));
	if (showDetails && refLines.length) {
		strokeRefs(drawing, 'avenue', 'rgba(10, 13, 20, 0.45)', `rgba(255, 246, 228, ${Math.min(0.75, 0.4 + 0.12 * k)})`, 1);
		strokeRefs(drawing, 'river', 'rgba(8, 14, 26, 0.55)', 'rgba(110, 186, 242, 0.95)', 1.6);
	}
	stroke(lines.municipio, '#b8c3d3', 0.9 / k);
	stroke(lines.outline, 'rgba(255, 255, 255, 0.6)', 0.9 / k);
	if (showDetails && refPoints.length) drawLabels(ctx);
	drawOverlay();
}

// A dark casing under a light core reads on any tract color.
function strokeRefs({ ctx, trace }: ReturnType<typeof prepare>,
	kind: RefLine['kind'], casing: string, core: string, w: number) {
	ctx.beginPath();
	for (const l of refLines) if (l.kind === kind) for (const r of l.screen) trace(r, false);
	ctx.strokeStyle = casing;
	ctx.lineWidth = (w + 1.6) / zoomT.k;
	ctx.stroke();
	ctx.strokeStyle = core;
	ctx.lineWidth = w / zoomT.k;
	ctx.stroke();
}

const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const SERIF = "'MMe Serif', Georgia, serif";

// Names in screen space, most important first; a name that would overlap one already placed waits
// for more zoom. Nature in italic serif, people's places in sans, as maps have long done.
function drawLabels(ctx: CanvasRenderingContext2D) {
	const dpr = window.devicePixelRatio || 1;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.textBaseline = 'middle';
	ctx.lineJoin = 'round';
	const k = zoomT.k;
	// Keep place names out from under the zoom buttons.
	const m = base.getBoundingClientRect();
	const placed = ['.zoom-controls'].map((q) => container.querySelector(q)!.getBoundingClientRect())
		.filter((r) => r.width > 0)
		.map((r) => [r.left - m.left - 4, r.top - m.top - 4, r.right - m.left + 4, r.bottom - m.top + 4]);
	const claim = (x0: number, y0: number, x1: number, y1: number) => {
		if (x0 < 2 || y0 < 2 || x1 > width - 2 || y1 > height - 2) return false;
		if (placed.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])) return false;
		placed.push([x0, y0, x1, y1]);
		return true;
	};
	const at = (a: ArrayLike<number>, b: ArrayLike<number>, i = 0) =>
		zoomT.apply([a[2 * i] + (b[2 * i] - a[2 * i]) * t, a[2 * i + 1] + (b[2 * i + 1] - a[2 * i + 1]) * t]);
	const measure = (text: string, font: string, spacing: string) => {
		ctx.font = font;
		ctx.letterSpacing = spacing;
		return ctx.measureText(text).width;
	};
	const write = (text: string, x: number, y: number, fill: string) => {
		ctx.lineWidth = 3;
		ctx.strokeStyle = 'rgba(10, 12, 18, 0.82)';
		ctx.strokeText(text, x, y);
		ctx.fillStyle = fill;
		ctx.fillText(text, x, y);
	};
	const mark = (x: number, y: number, peak: boolean) => {
		ctx.beginPath();
		if (peak) {
			ctx.moveTo(x, y - 4);
			ctx.lineTo(x + 4, y + 3);
			ctx.lineTo(x - 4, y + 3);
			ctx.closePath();
		} else {
			ctx.arc(x, y, 2.6, 0, 2 * Math.PI);
		}
		ctx.lineWidth = 1.5;
		ctx.strokeStyle = 'rgba(10, 12, 18, 0.85)';
		ctx.stroke();
		ctx.fillStyle = peak ? 'rgba(236, 226, 206, 0.95)' : '#ffffff';
		ctx.fill();
	};

	// Names shrink a little on small maps, so a phone shows the same city, not just its labels.
	const fs = (px: number) => Math.round(px * Math.max(0.78, Math.min(1, width / 800)) * 2) / 2;
	ctx.textAlign = 'center';
	for (const p of refPoints.filter((q) => q.kind === 'municipio').sort((a, b) => b.rank - a.rank)) {
		const size = fs(p.rank > 1e6 ? 16 : p.rank > 3e5 ? 13.5 : p.rank > 1e5 ? 12 : 10.5);
		const text = p.label.toUpperCase();
		const w = measure(text, `600 ${size}px ${SANS}`, '0.08em');
		const [x, y0] = at(p.screen[from], p.screen[to]);
		// If a bigger neighbor took the spot, try just above or below before giving up.
		for (const y of [y0, y0 - size - 4, y0 + size + 4]) {
			if (claim(x - w / 2 - 2, y - size / 2 - 2, x + w / 2 + 2, y + size / 2 + 2)) {
				write(text, x, y, p.id === selectedMun ? '#fbbf24' : 'rgba(255, 255, 255, 0.95)');
				break;
			}
		}
	}
	for (const p of refPoints) {
		if (p.kind === 'municipio' || (p.kind === 'landmark' && k < 1.4)) continue;
		const [x, y] = at(p.screen[from], p.screen[to]);
		if (p.kind === 'range') {
			const text = p.label.toUpperCase();
			const w = measure(text, `italic ${fs(12.5)}px ${SERIF}`, '0.2em');
			ctx.textAlign = 'center';
			if (claim(x - w / 2, y - 8, x + w / 2, y + 8)) write(text, x, y, 'rgba(236, 226, 206, 0.7)');
			continue;
		}
		const natural = p.kind === 'peak';
		const size = fs(natural ? 12 : 11);
		const w = measure(p.label, natural ? `italic ${size}px ${SERIF}` : `500 ${size}px ${SANS}`, '0px');
		if (!claim(x - 5, y - size / 2 - 1, x + 8 + w + 2, y + size / 2 + 1)) continue;
		mark(x, y, natural);
		ctx.textAlign = 'left';
		write(p.label, x + 8, y, natural ? 'rgba(236, 226, 206, 0.92)' : 'rgba(255, 255, 255, 0.92)');
	}
	ctx.textAlign = 'center';
	for (const l of refLines) {
		if (l.kind === 'avenue' && k < 1.6) continue;
		const font = l.kind === 'river' ? `italic ${fs(11.5)}px ${SERIF}` : `500 ${fs(10.5)}px ${SANS}`;
		const w = measure(l.name, font, '0px');
		for (const [piece, i] of l.spots) {
			const r = l.screen[piece];
			const last = r[from].length / 2 - 1;
			const [x, y] = at(r[from], r[to], i);
			const [x1, y1] = at(r[from], r[to], Math.max(0, i - 2));
			const [x2, y2] = at(r[from], r[to], Math.min(last, i + 2));
			let angle = Math.atan2(y2 - y1, x2 - x1);
			if (angle > Math.PI / 2) angle -= Math.PI;
			else if (angle < -Math.PI / 2) angle += Math.PI;
			const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
			const hw = (w * c + 12 * s) / 2 + 2, hh = (w * s + 12 * c) / 2 + 2;
			if (!claim(x - hw, y - hh, x + hw, y + hh)) continue;
			ctx.save();
			ctx.translate(x, y);
			ctx.rotate(angle);
			write(l.name, 0, 0, l.kind === 'river' ? 'rgba(150, 205, 245, 0.95)' : 'rgba(255, 246, 228, 0.9)');
			ctx.restore();
			break;
		}
	}
	ctx.letterSpacing = '0px';
}

function drawOverlay() {
	const { ctx, trace } = prepare(overlay, currentFrame());
	const outline = (list: Tract[], fill: string, w: number) => {
		if (!list.length) return;
		ctx.beginPath();
		for (const tr of list) for (const ring of tr.screen) trace(ring, true);
		ctx.fillStyle = fill;
		ctx.fill('evenodd');
		ctx.strokeStyle = '#fbbf24';
		ctx.lineWidth = w / zoomT.k;
		ctx.stroke();
	};
	outline(selectedMun ? tracts.filter((tr) => tr.municipio === selectedMun) : [], 'rgba(251, 191, 36, 0.08)', 1);
	if (selected) {
		ctx.beginPath();
		for (const ring of selected.screen) trace(ring, true);
		outlineSelection(ctx, zoomT.k);
	}
	if (hovered && hovered !== selected) outline([hovered], 'rgba(255, 255, 255, 0.15)', 1.5);
	if (selected && !timer) locateSelection(ctx, framing(from, to, t)!.box, zoomT.k);
}

function shapeLabel(shape: string) {
	return document.querySelector<HTMLButtonElement>(`[data-shape="${shape}"]`)?.textContent ?? shape;
}

function syncSlider() {
	const pct = Math.round(t * 100);
	morphSlider.value = String(pct);
	morphPct.textContent = `${pct}%`;
	morphEnds.textContent = `${shapeLabel(from)} ↔ ${shapeLabel(to)}`;
}

function showShape(shape: string) {
	manualStep = false;
	if (shape === 'land' && shapeNames.includes('people')) {
		from = 'land';
		to = 'people';
		t = 0;
	} else if (shape !== 'land' && shapeNames.includes('land')) {
		from = 'land';
		to = shape;
		t = 1;
	} else {
		from = to = shape;
		t = 1;
	}
	setActiveShape(shape);
	syncSlider();
	draw();
}

function morphTo(shape: string, delay = 0, length = MORPH_MS) {
	const settled = (t === 1 && shape === to) || (t === 0 && shape === from);
	if (!shapeNames.includes(shape) || (settled && shape === targetShape)) return;
	timer?.stop();
	timer = null;
	manualStep = false;
	targetShape = shape;
	hovered = null;
	hideTooltip();
	setActiveShape(shape);
	renderSelection();
	syncURL();
	if (reducedMotion) {
		showShape(shape);
		if (zoomT.k > 1) zoomToSelection(0);
		return;
	}
	startSegment(delay, length);
}

function startSegment(delay = 0, length = MORPH_MS) {
	({ from, to, t } = nextSegment(from, to, t, targetShape));
	if (from === to) return showShape(to);
	syncSlider();
	const follow = zoom.follow(zoomT.k > 1 ? framing(to) : null);
	const start = t;
	const duration = Math.max(1, (1 - start) * (to === targetShape ? length : 420));
	timer = d3.timer((elapsed) => {
		const k = Math.min(1, elapsed / duration);
		const progress = d3.easeCubicInOut(k);
		const frame = follow?.(progress);
		if (frame?.transform) zoomT = frame.transform;
		t = start + (1 - start) * (frame?.fraction ?? progress);
		syncSlider();
		draw();
		if (k === 1) {
			timer!.stop();
			timer = null;
			if (to !== targetShape) startSegment();
		}
	}, delay);
}

function setActiveShape(shape: string) {
	document.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((b) => setPressed(b, b.dataset.shape === shape));
}

function tractAt(sx: number, sy: number): Tract | null {
	const [x, y] = zoomT.invert([sx, sy]);
	return placeAtInterpolated(
		tracts, x, y, t,
		(tr) => tr.box[from], (tr) => tr.box[to],
		(tr) => tr.screen.map((ring) => ring[from]), (tr) => tr.screen.map((ring) => ring[to]),
	);
}

function describe(tr: Tract) {
	const v = vars.get(colorVar);
	let value = '';
	if (v?.id === 'empty') {
		const other = homes.municipios[tr.municipio];
		value = `${labelOf(v)}: ${vacancy(homes.tracts[tr.index])} · ${munNames[tr.municipio]} ${vacancy(other)}`;
	} else if (v) {
		const x = valueOf(tr, v.id);
		const m = munValue(tr.municipio, v.id);
		value = `${labelOf(v)}: ${x === null ? S.notPublished : format(v, x)}${m === null ? '' : ` (${munNames[tr.municipio]} ${format(v, m)})`}`;
	} else if (colorVar === 'density') {
		value = `${num(Math.round(tr.population / tr.areaKm2))} ${S.perKm2}`;
	}
	return { title: `${S.tract} ${tr.code}, ${munNames[tr.municipio]}`, people: `${num(tr.population)} ${S.people}`, value };
}

function hideTooltip() {
	tooltip.style.opacity = '0';
}

function onPointer(event: PointerEvent) {
	if (timer || !tracts.length || event.pointerType === 'touch') return;
	const rect = base.getBoundingClientRect();
	const found = tractAt(event.clientX - rect.left, event.clientY - rect.top);
	if (found === hovered) {
		if (found) showTooltip(tooltip, event);
		return;
	}
	hovered = found;
	drawOverlay();
	if (!found) return hideTooltip();
	const d = describe(found);
	showTooltip(tooltip, event, [d.title, d.people, d.value]);
}

const zoom = mapZoom(base, zoomLimits.city, reducedMotion, (transform) => {
	zoomT = transform;
	hovered = null;
	hideTooltip();
	draw();
});

base.addEventListener('pointermove', onPointer);
base.addEventListener('pointerleave', () => {
	hovered = null;
	drawOverlay();
	hideTooltip();
});
base.addEventListener('click', (event) => {
	if (timer || !tracts.length) return;
	const rect = base.getBoundingClientRect();
	select(tractAt(event.clientX - rect.left, event.clientY - rect.top));
});

function select(item: string | Tract | null) {
	selected = typeof item === 'string' ? null : item;
	selectedMun = typeof item === 'string' ? item : null;
	search.show(item);
	renderSelection();
	drawOverlay();
	syncURL();
}

document.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((b) => b.addEventListener('click', () => morphTo(b.dataset.shape!)));
morphSlider.addEventListener('input', () => {
	timer?.stop();
	timer = null;
	hovered = null;
	hideTooltip();
	const pct = Number(morphSlider.value);
	t = pct / 100;
	manualStep = from !== to && pct > 0 && pct < 100;
	morphPct.textContent = `${pct}%`;
	const next = t < 0.5 ? from : to;
	if (next !== targetShape) {
		targetShape = next;
		setActiveShape(targetShape);
		renderSelection();
	}
	const focus = zoomT.k > 1 ? framing(from, to, t) : null;
	if (focus) zoom.focus(focus, 0);
	else draw();
});
morphSlider.addEventListener('change', syncURL);
const colorSelect = document.getElementById('color-select') as HTMLSelectElement;
colorSelect.addEventListener('change', () => {
	colorVar = colorSelect.value;
	renderLegend();
	renderSelection();
	draw();
	syncURL();
});
const detailsButton = document.getElementById('details') as HTMLButtonElement;
detailsButton.addEventListener('click', () => {
	showDetails = !showDetails;
	detailsButton.setAttribute('aria-pressed', String(showDetails));
	syncURL();
	draw();
});

function renderLegend() {
	const legend = d3.select('#legend');
	legend.text(''); // everything, text included: the page sends a first legend to hold this space
	const v = vars.get(colorVar);
	measureNote(v, es);
	const gradient = (scale: (x: number) => string, lo: number, hi: number, log = false) => {
		const stops = d3.range(0, 1.0001, 0.1).map((k) => scale(log ? lo * Math.pow(hi / lo, k) : lo + (hi - lo) * k)).join(', ');
		legend.append('div').attr('class', 'legend-bar').style('background', `linear-gradient(to right, ${stops})`);
	};
	if (v || colorVar === 'density') legend.append('div').attr('class', 'legend-title').text(colorSelect.selectedOptions[0]?.textContent ?? '');
	if (v) {
		const [lo, hi] = v.domain;
		legend.append('div').attr('class', 'legend-item').text(`≤ ${format(v, lo)}`);
		gradient(rateScales.get(v.id)!, lo, hi);
		legend.append('div').attr('class', 'legend-item').text(`≥ ${format(v, hi)}`);
	} else if (colorVar === 'density') {
		legend.append('div').attr('class', 'legend-item').text(`≤ ${num(500)} / km²`);
		gradient(densityScale, 500, 30000, true);
		legend.append('div').attr('class', 'legend-item').text(`≥ ${num(30000)} / km²`);
	}
	if (colorVar !== 'municipio') {
		const key = legend.append('div').attr('class', 'legend-item');
		key.append('span').attr('class', 'legend-swatch').style('background', NO_DATA);
		key.append('span').text(colorVar === 'density' ? S.noResidents : S.noValue);
	}
}

function renderSelection() {
	const el = document.getElementById('selection')!;
	if (selected) {
		const d = describe(selected);
		el.replaceChildren(textElement('strong', d.title), ` · ${d.people}`);
		if (d.value) el.append(textElement('div', d.value));
		if (targetShape === 'empty' || targetShape === 'people') {
			const q = quality[targetShape];
			const deviations: Record<string, number> = q.area_warnings_pct;
			const coverage: Record<string, number> = q.covered_pct;
			const count = targetShape === 'empty' ? homes.tracts[selected.index][0] : selected.population;
			areaNote(el, deviations[selected.id], {
				sizeBy: targetShape, minimum: count === null || count < q.floor_value, covered: coverage[selected.id], es,
			});
		}
	} else if (selectedMun) {
		const list = tracts.filter((tr) => tr.municipio === selectedMun);
		const v = vars.get(colorVar);
		const m = v ? munValue(selectedMun, v.id) : null;
		const measure = v?.id === 'empty' ? vacancy(homes.municipios[selectedMun]) : v && m !== null ? format(v, m) : null;
		const scope = es ? 'Municipio completo' : 'Whole municipio';
		el.replaceChildren(textElement('strong', munNames[selectedMun]),
			` · ${num(list.length)} ${S.tracts} · ${num(d3.sum(list, (tr) => tr.population))} ${S.inUrbanTracts}`);
		if (v && measure) el.append(textElement('div', `${scope} · ${labelOf(v)} ${measure}`));
	}
	el.hidden = !selected && !selectedMun;
}

// Shareable state: ?shape=empty&color=car&tract=1903900010250 (or &m=018, or &from=land&shape=people&step=72). The language link keeps it.
function syncURL() {
	const shape = manualStep
		? `${morphEnds.textContent} ${Math.round(t * 100)}%`
		: document.querySelector('[data-shape].active')?.textContent;
	base.setAttribute('aria-label', `Monterrey · ${es ? 'Tamaño' : 'Size'}: ${shape} · Color: ${colorSelect.selectedOptions[0].textContent}`);
	const p = new URLSearchParams();
	writeCityMorph(p, from, to, targetShape, t, manualStep);
	if (colorVar !== 'empty') p.set('color', colorVar);
	if (!showDetails) p.set('details', '0');
	if (selected) p.set('tract', selected.id);
	else if (selectedMun) p.set('m', selectedMun);
	writeLinks(p, selected?.municipio ?? selectedMun);
}

function applyURL() {
	const p = new URLSearchParams(location.search);
	showDetails = p.get('details') !== '0';
	detailsButton.setAttribute('aria-pressed', String(showDetails));
	const parsed = parseCityMorph(p, shapeNames);
	targetShape = parsed.targetShape;
	restoredStep = parsed.from !== null && parsed.to !== null && parsed.t !== null;
	if (restoredStep) {
		from = parsed.from!;
		to = parsed.to!;
		t = parsed.t!;
		manualStep = true;
	} else {
		manualStep = false;
	}
	const c = p.get('color');
	if (c && (vars.has(c) || c === 'density' || c === 'municipio')) colorVar = c;
	colorSelect.value = colorVar;
	selected = tracts.find((tr) => tr.id === p.get('tract')) ?? null;
	const m = p.get('m');
	selectedMun = !selected && m && munCodes.includes(m) ? m : null;
	search.show(selected ?? selectedMun);
}

function framing(a: string, b = a, frac = 1) {
	if (selected) {
		if (a === b || frac <= 0) return { box: selected.box[a], rings: selected.screen.map((ring) => ring[a]) };
		if (frac >= 1) return { box: selected.box[b], rings: selected.screen.map((ring) => ring[b]) };
		return interpolateSelection(selected.screen.map((ring) => ring[a]), selected.screen.map((ring) => ring[b]), frac);
	}
	if (!selectedMun) return null;
	const list = tracts.filter((tr) => tr.municipio === selectedMun);
	const boxesA = list.map((tr) => tr.box[a]);
	if (a === b || frac <= 0) {
		return { box: [
			d3.min(boxesA, (r) => r[0])!, d3.min(boxesA, (r) => r[1])!,
			d3.max(boxesA, (r) => r[2])!, d3.max(boxesA, (r) => r[3])!,
		] };
	}
	const boxesB = list.map((tr) => tr.box[b]);
	if (frac >= 1) {
		return { box: [
			d3.min(boxesB, (r) => r[0])!, d3.min(boxesB, (r) => r[1])!,
			d3.max(boxesB, (r) => r[2])!, d3.max(boxesB, (r) => r[3])!,
		] };
	}
	return { box: interpolateBoxes(boxesA, boxesB, frac) };
}

function zoomToSelection(duration = 750) {
	const focus = framing(from, to, t);
	if (focus) zoom.focus(focus, duration);
}

const search = placeSearch<string | Tract>((q) => {
	if (!q) return [];
	if (/^\d{3}$/.test(q)) return munCodes.filter((m) => m === q);
	if (/^\d{5}$/.test(q)) return munCodes.filter((m) => tracts.some((tr) => tr.municipio === m && tr.id.startsWith(q)));
	if (/\d/.test(q)) return findTracts(tracts, munNames, q);
	return munCodes.filter((m) => fold(munNames[m]).includes(q))
		.sort((a, b) => Number(fold(munNames[b]).startsWith(q)) - Number(fold(munNames[a]).startsWith(q)));
}, (item) => typeof item === 'string' ? munNames[item] : describe(item).title, (item) => {
	if (!item) return select(null);
	if (timer) {
		timer.stop();
		timer = null;
		showShape(targetShape);
	}
	select(item);
	zoomToSelection();
});

load().catch(() => mapFailed(es
	? 'No se pudo cargar el mapa. Recarga la página o consulta las cifras abajo.'
	: 'The map could not load. Reload to try again, or read the census figures below.'));
