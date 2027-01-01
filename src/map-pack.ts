// The Mexico map, written small for the page to download. Every number comes back exactly as it was.
// mexico.topo.json stays the source. scripts/cartogram/pack.ts writes the packed copy.
type View = { transform: { scale: number[]; translate: number[] }; arcs: number[][][] };
type Place = {
	type: string;
	arcs: number[][] | number[][][];
	properties: { id: string; name: string; state: string; population: number };
};
export type CountryMap = View & {
	type: string;
	cartogram: View;
	objects: { municipios: { type: string; geometries: Place[] } };
};
export type PackedMap = ReturnType<typeof pack>;

// Whole numbers as text, in the 91 characters from # to ~ with ! in place of the backslash.
// Below 64, sign included, a number takes one character. A larger one carries on after all
// the first characters, so the server's gzip meets one kind of character at a time.
const SMALL = 64, REST = 91 - SMALL;

export function write(numbers: number[]) {
	const first: number[] = [], more: number[] = [];
	for (const n of numbers) {
		let code = n < 0 ? -2 * n - 1 : 2 * n;
		let row = first;
		while (code >= SMALL) {
			code -= SMALL;
			row.push(SMALL + code % REST);
			code = Math.floor(code / REST);
			row = more;
		}
		row.push(code);
	}
	return [...first, ...more].map((code) => String.fromCharCode(code === 57 ? 33 : code + 35)).join('');
}

export function read(text: string, count: number) {
	const numbers = new Int32Array(count);
	let more = count;
	const character = (i: number) => {
		const c = text.charCodeAt(i);
		return c === 33 ? 57 : c - 35;
	};
	const whole = (code: number): number => code >= SMALL ? code + REST * whole(character(more++)) : code;
	for (let i = 0; i < count; i++) {
		const code = whole(character(i));
		numbers[i] = code & 1 ? ~(code >> 1) : code >> 1;
	}
	if (more !== text.length) throw new Error('Damaged map file');
	return numbers;
}

// Neighbouring points bend alike, so a step on land nearly gives away the same step between people.
// One 2×2 matrix follows the bend. After each step it is corrected by just enough to explain that step.
// It only adds, multiplies, divides and rounds, which every browser does alike.
function follow() {
	let a = 1, b = 0, c = 0, d = 1;
	let x = 0, y = 0, u = 0, v = 0;
	return {
		guess(dx: number, dy: number) {
			x = dx;
			y = dy;
			u = a * x + b * y;
			v = c * x + d * y;
			return [Math.round(u), Math.round(v)];
		},
		learn(du: number, dv: number) {
			const size = x * x + y * y + 1;
			const missU = (du - u) / size, missV = (dv - v) / size;
			a += missU * x;
			b += missU * y;
			c += missV * x;
			d += missV * y;
		},
	};
}

function advance(at: number[], dx: number, dy: number, du: number, dv: number) {
	at[0] += dx;
	at[1] += dy;
	at[2] += du;
	at[3] += dv;
}

export function pack(map: CountryMap) {
	const lengths: number[] = [], starts: number[] = [], points: number[] = [];
	const x: number[] = [], y: number[] = [], missU: number[] = [], missV: number[] = [];
	const ends = new Map<string, number>();
	const bend = follow();
	map.arcs.forEach((land, line) => {
		const people = map.cartogram.arcs[line];
		const at = [...land[0], ...people[0]];
		// Most lines start where an earlier one starts or ends. Count the ends back to it, or write 0 and the point.
		const known = ends.get(at.join());
		starts.push(known === undefined ? 0 : 2 * line - known);
		if (known === undefined) points.push(...at);
		ends.set(at.join(), 2 * line);
		lengths.push(land.length);
		for (let i = 1; i < land.length; i++) {
			const [dx, dy] = land[i], [du, dv] = people[i];
			const [u, v] = bend.guess(dx, dy);
			x.push(dx);
			y.push(dy);
			missU.push(du - u);
			missV.push(dv - v);
			bend.learn(du, dv);
			advance(at, dx, dy, du, dv);
		}
		ends.set(at.join(), 2 * line + 1);
	});
	const places = map.objects.municipios.geometries;
	return {
		land: map.transform, people: map.cartogram.transform,
		lengths, starts, points, steps: [x, y, missU, missV].map(write),
		ids: places.map((p) => p.properties.id),
		names: places.map((p) => p.properties.name),
		population: places.map((p) => p.properties.population),
		arcs: places.map((p) => p.arcs),
	};
}

export function unpack(packed: PackedMap): CountryMap {
	const { lengths, starts, points, ids, names, population } = packed;
	const count = lengths.reduce((sum, n) => sum + n - 1, 0);
	const [x, y, missU, missV] = packed.steps.map((text) => read(text, count));
	const land: number[][][] = [], people: number[][][] = [], ends: number[][] = [];
	const bend = follow();
	let step = 0, fresh = 0;
	lengths.forEach((length, line) => {
		const start = starts[line] ? ends[2 * line - starts[line]] : points.slice(fresh, fresh += 4);
		const at = [...start];
		const onLand = [start.slice(0, 2)], byPeople = [start.slice(2)];
		for (let i = 1; i < length; i++, step++) {
			const dx = x[step], dy = y[step];
			const [u, v] = bend.guess(dx, dy);
			const du = u + missU[step], dv = v + missV[step];
			onLand.push([dx, dy]);
			byPeople.push([du, dv]);
			bend.learn(du, dv);
			advance(at, dx, dy, du, dv);
		}
		land.push(onLand);
		people.push(byPeople);
		ends.push(start, at);
	});
	const geometries = packed.arcs.map((arcs, i) => ({
		type: Array.isArray(arcs[0][0]) ? 'MultiPolygon' : 'Polygon',
		arcs,
		properties: { id: ids[i], name: names[i], state: ids[i].slice(0, 2), population: population[i] },
	}));
	return {
		type: 'Topology', transform: packed.land, arcs: land,
		cartogram: { arcs: people, transform: packed.people },
		objects: { municipios: { type: 'GeometryCollection', geometries } },
	};
}
