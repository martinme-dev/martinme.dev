// Both maps use the same paired screen coordinates for fills, borders and selection.
export type Ring = Record<string, Float32Array>;
export type Mesh = { indices: number[]; screen: Ring[] };
type Place = { box: Record<string, number[]>; indices: number[][] };
type Frame = {
	width: number; height: number; from: string; to: string; t: number;
	zoom: { x: number; y: number; k: number };
};

// Every point lies between the interpolated minima and maxima of its two
// boxes, even if different vertices define the extremes. Keep whole shapes
// (including holes), a margin for strokes, and the original paint order.
export function visiblePlaces<T extends Place>(all: T[], frame: Frame) {
	const { width, height, from, to, t, zoom: { x, y, k } } = frame;
	if (k === 1 && !x && !y) return { places: all, borders: null };
	const margin = 4; // CSS pixels, including half of the widest stroke at maximum zoom.
	const left = (-x - margin) / k, right = (width - x + margin) / k;
	const top = (-y - margin) / k, bottom = (height - y + margin) / k;
	const places = all.filter(({ box }) => {
		const a = box[from], b = box[to], u = 1 - t;
		return u * a[0] + t * b[0] <= right && u * a[2] + t * b[2] >= left &&
			u * a[1] + t * b[1] <= bottom && u * a[3] + t * b[3] >= top;
	});
	if (places.length === all.length) return { places: all, borders: null };
	const borders = new Set<number>();
	for (const p of places) for (const ring of p.indices) for (const i of ring) borders.add(i < 0 ? ~i : i);
	return { places, borders };
}

export function prepare(canvas: HTMLCanvasElement, frame: Frame, borders: Set<number> | null = null) {
	const { width, height, from, to, t, zoom: { x, y, k } } = frame;
	const ctx = canvas.getContext('2d')!;
	const dpr = window.devicePixelRatio || 1;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, width, height);
	ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);

	function trace(ring: Ring, close: boolean) {
		const a = ring[from], b = ring[to];
		ctx.moveTo(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
		for (let i = 2; i < a.length; i += 2) {
			ctx.lineTo(a[i] + (b[i] - a[i]) * t, a[i + 1] + (b[i + 1] - a[i + 1]) * t);
		}
		if (close) ctx.closePath();
	}

	function stroke(mesh: Mesh, style: string, lineWidth: number) {
		ctx.beginPath();
		for (let i = 0; i < mesh.indices.length; i++) {
			if (!borders || borders.has(mesh.indices[i])) trace(mesh.screen[i], false);
		}
		ctx.strokeStyle = style;
		ctx.lineWidth = lineWidth;
		ctx.stroke();
	}
	return { ctx, trace, stroke };
}
