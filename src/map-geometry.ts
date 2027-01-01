// One set of INEGI identifiers, several arrangements of the same borders.
export type Territory =
	| { type: 'Polygon'; coordinates: number[][][] }
	| { type: 'MultiPolygon'; coordinates: number[][][][] };
export type CensusFeature<T> = { type: 'Feature'; properties: T; geometry: Territory };

interface Place {
	properties: { id: string };
	type: string;
	arcs: number[][] | number[][][];
}

interface Quantized {
	transform: { scale: number[]; translate: number[] };
	arcs: number[][][];
}

// Draw order matters where shapes overlap. It needn't match the order of the data table.
export function censusIndex(ids: string[], places: Pick<Place, 'properties'>[]) {
	const rows = new Map(ids.map((id, i) => [id, i]));
	const drawn = new Set(places.map((g) => g.properties.id));
	if (ids.length !== rows.size || places.length !== drawn.size || drawn.size !== rows.size) {
		throw new Error('Each census area needs exactly one row and one shape');
	}
	for (const id of drawn) if (!rows.has(id)) throw new Error(`Missing census row for ${id}`);
	return rows;
}

// The same arc and vertex indices drive the borders, interpolated fills and terrain.
export function decodeArcs({ transform, arcs }: Quantized, land?: Quantized) {
	if (land && arcs.length !== land.arcs.length) throw new Error('Mismatched border count');
	const [sx, sy] = transform.scale;
	const [tx, ty] = transform.translate;
	if (![sx, sy, tx, ty].every(Number.isFinite)) throw new Error('Invalid coordinate transform');
	return arcs.map((arc, i) => {
		if (arc.length < 2 || (land && arc.length !== land.arcs[i].length)) {
			throw new Error(`Unexpected point count in border ${i}`);
		}
		// Keep both coordinates in one array. Decode at double precision before
		// rounding to pixels, including for the terrain triangulation.
		const out = new Float64Array(2 * arc.length);
		let x = 0, y = 0;
		for (let j = 0; j < arc.length; j++) {
			const [dx, dy] = arc[j];
			if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error(`Invalid point in border ${i}`);
			out[2 * j] = (x += dx) * sx + tx;
			out[2 * j + 1] = (y += dy) * sy + ty;
		}
		return out;
	});
}

// A ring walks whole arcs, sometimes backwards. Adjacent arcs share exactly
// one endpoint and the final point must meet the first.
export function stitch<T extends Float32Array | Float64Array>(
	arcs: T[], ring: number[], ArrayType: new (length: number) => T,
): T {
	const extent = ring.reduce((n, i) => n + arcs[i < 0 ? ~i : i].length - 2, 2);
	if (extent < 8) throw new Error('Too few points to enclose a place');
	const out = new ArrayType(extent);
	let n = 0;
	for (const i of ring) {
		const arc = arcs[i < 0 ? ~i : i];
		const first = i < 0 ? arc.length - 2 : 0;
		if (n) {
			n -= 2;
			if (out[n] !== arc[first] || out[n + 1] !== arc[first + 1]) throw new Error('Disconnected borders');
		}
		if (i >= 0) {
			out.set(arc, n);
			n += arc.length;
		} else {
			for (let j = first; j >= 0; j -= 2) {
				out[n++] = arc[j];
				out[n++] = arc[j + 1];
			}
		}
	}
	if (out[0] !== out[n - 2] || out[1] !== out[n - 1]) throw new Error('Open border');
	return out;
}

// A ring around a hole runs in the opposite direction, so it subtracts.
export function polygonArea(rings: (Float32Array | Float64Array)[]) {
	let sum = 0;
	for (const ring of rings) {
		let twice = 0;
		for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
			twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
		}
		sum += twice / 2;
	}
	return Math.abs(sum);
}

// People per square kilometre from equal-area metres². Null when either input is non-positive or invalid.
export function densityPerKm2(population: number, areaM2: number): number | null {
	if (!Number.isFinite(population) || !Number.isFinite(areaM2) || population <= 0 || areaM2 <= 0) return null;
	return population / (areaM2 / 1e6);
}

// Keep the same vertex order in the terrain check and in the renderer.
export function terrainPoints(arcs: Float64Array[], anchors: number[], scale: number) {
	const coords = new Float64Array(arcs.reduce((n, a) => n + a.length, anchors.length));
	let offset = 0;
	for (const arc of arcs) {
		coords.set(arc, offset);
		offset += arc.length;
	}
	for (const a of anchors) coords[offset++] = a * scale;
	return coords;
}

export function ringsOf(place: Place): number[][] {
	if (place.type === 'Polygon') return place.arcs as number[][];
	if (place.type === 'MultiPolygon') return (place.arcs as number[][][]).flat();
	throw new Error(`Unexpected census geometry: ${place.type}`);
}

// Classify an arc by its neighbours once. Matching coordinates would break when the map bends.
// A negative TopoJSON index traverses the same arc backwards.
export function bordersByGroup<T extends Place>(places: T[], group: (place: T) => string) {
	const owners = new Map<number, T[]>();
	for (const g of places) {
		for (const ring of ringsOf(g)) for (const i of ring) {
			const arc = i < 0 ? ~i : i;
			const ownersHere = owners.get(arc);
			if (!ownersHere) owners.set(arc, [g]);
			else if (!ownersHere.includes(g)) ownersHere.push(g);
		}
	}
	const interior: number[] = [], boundary: number[] = [], outline: number[] = [];
	for (const [arc, neighbors] of owners) {
		const [a, b] = neighbors;
		if (neighbors.length > 2) throw new Error(`Ambiguous census border: ${arc}`);
		if (!b) outline.push(arc);
		else if (group(a) === group(b)) interior.push(arc);
		else boundary.push(arc);
	}
	return { interior, boundary, outline };
}

// Project once at each layout size. Animation interpolates these compact screen coordinates.
type Projection = (point: [number, number]) => [number, number] | null;
export function project(p: Projection, coords: number[][]) {
	const out = new Float32Array(coords.length * 2);
	coords.forEach((c, i) => {
		const [x, y] = p(c as [number, number])!;
		out[2 * i] = x;
		out[2 * i + 1] = y;
	});
	return out;
}

export function bounds(arrays: (Float32Array | Float64Array)[]) {
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (const a of arrays) for (let i = 0; i < a.length; i += 2) {
		x0 = Math.min(x0, a[i]); x1 = Math.max(x1, a[i]);
		y0 = Math.min(y0, a[i + 1]); y1 = Math.max(y1, a[i + 1]);
	}
	return [x0, y0, x1, y1];
}
