import mexico from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import { decodeArcs, ringsOf } from './map-geometry.ts';
import { fitPlane } from './map-plane.ts';
import type { Pair } from './border-frame.ts';

// Build time only. The reader needs eight arcs, not the national dataset.
const neighbors = ['19026', '19031'].map(id => {
	const g = mexico.objects.municipios.geometries.find(g => g.properties.id === id);
	if (!g || ringsOf(g).length !== 1) throw new Error('Expected one outer ring for ' + id);
	return g;
});
export const places = neighbors.map(g => g.properties);
const rings = neighbors.map(g => ringsOf(g)[0]);
const common = rings[0].filter(i => rings[1].includes(~i));
if (common.length !== 1 || common[0] < 0) throw new Error('Expected one forward arc from Guadalupe');
export const arc = common[0];

const absolute = (i: number) => i < 0 ? ~i : i;
const ids = [...new Set(rings.flat().map(absolute))];
const local = (i: number) => i < 0 ? ~ids.indexOf(~i) : ids.indexOf(i);
const select = (drawing: Parameters<typeof decodeArcs>[0]) => ({
	transform: drawing.transform,
	arcs: ids.map(i => drawing.arcs[i]),
});
const land = select(mexico);
const project = (drawing: typeof land) =>
	fitPlane(decodeArcs(drawing, land), 520, 420, 22).lines.map(line => Array.from(line));

export const pair: Pair = {
	land: project(land),
	people: project(select(mexico.cartogram)),
	rings: rings.map(ring => ring.map(local)),
	shared: local(arc),
};
