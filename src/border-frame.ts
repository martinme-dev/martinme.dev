import { polygonArea, stitch } from './map-geometry.ts';

// The two drawings share one set of arc indices. An arc is stored only once,
// even when the two municipios read it in opposite directions.
export interface Pair {
	land: number[][];
	people: number[][];
	rings: number[][];
	shared: number;
}

export function borderFrame(pair: Pair, step: number) {
	const t = step / 100;
	const arcs = pair.land.map((from, i) =>
		Float64Array.from(from, (x, j) => x + t * (pair.people[i][j] - x)));
	const shapes = pair.rings.map(ring => stitch(arcs, ring, Float64Array));
	const [a, b] = shapes.map(shape => polygonArea([shape]));
	const share = 100 * a / (a + b);
	// Label anchors in the 520 × 420 close-up, away from the shared edge.
	const labels = [[131 + t * 69, 133 + t * 118], [223 + t * 124, 268 - t]];
	const edge = arcs[pair.shared];
	const points = Array.from({ length: edge.length / 2 }, (_, i) => [edge[2 * i], edge[2 * i + 1]]);
	return {
		shapes: shapes.map(ring => 'M' + ring.join(' ') + 'Z'),
		edge: 'M' + edge.join(' '),
		points, labels, shares: [share, 100 - share],
	};
}

export const percent = (n: number) => n.toFixed(1) + '%';
