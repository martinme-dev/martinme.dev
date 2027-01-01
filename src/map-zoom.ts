import { select, zoom, zoomIdentity, type ZoomTransform } from 'd3';
import { bounds, polygonArea } from './map-geometry.ts';

// The SVG and canvas maps leave ordinary page scrolling alone. A trackpad pinch sends
// small Ctrl-wheel deltas that need a boost. A mouse wheel notch usually does not.
export function wheelDelta(event: WheelEvent) {
	const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
	return -event.deltaY * unit * (event.ctrlKey && Math.abs(event.deltaY) < 50 ? 10 : 1);
}

export function zoomGesture(event: MouseEvent | WheelEvent | TouchEvent) {
	if (event.type === 'wheel') return event.ctrlKey || event.metaKey;
	if ('touches' in event) return event.touches.length >= 2;
	return !event.button;
}

// Keep context around ordinary selections. Give a tiny place room for both
// its outline and its fill without cropping the rest of that place.
const locatorSize = 24;

export const zoomLimits = {
	country: { fraction: 0.6, usual: 12, max: 96 },
	city: { fraction: 0.7, usual: 20, max: 60 },
} as const;
type Limits = (typeof zoomLimits)[keyof typeof zoomLimits];

export function focusScale([x0, y0, x1, y1]: number[], width: number, height: number, { fraction, usual, max }: Limits, area = Infinity) {
	const dx = x1 - x0, dy = y1 - y0;
	const fit = fraction / Math.max(dx / width, dy / height);
	const legible = locatorSize / Math.min(Math.max(dx, dy), Math.sqrt(area));
	return Math.max(1, Math.min(fit, Math.max(usual, legible), max));
}

// Keep the selected data color visible. A dark outer edge separates pale
// census colors from the gold line. Erase the inside on this overlay only.
export function outlineSelection(ctx: CanvasRenderingContext2D, k: number) {
	ctx.save();
	ctx.lineJoin = 'round';
	ctx.strokeStyle = '#0a1220';
	ctx.lineWidth = 7 / k;
	ctx.stroke();
	ctx.strokeStyle = '#ffe3a3';
	ctx.lineWidth = 3.5 / k;
	ctx.stroke();
	ctx.globalCompositeOperation = 'destination-out';
	ctx.fillStyle = '#000';
	ctx.fill('evenodd');
	ctx.restore();
}

// Draw four corners outside a tiny selection. Keep its actual outline and fill intact.
export function locateSelection(ctx: CanvasRenderingContext2D, [x0, y0, x1, y1]: number[], k: number) {
	if (Math.round(Math.max(x1 - x0, y1 - y0) * k) > locatorSize) return;
	ctx.save();
	ctx.translate((x0 + x1) / 2, (y0 + y1) / 2);
	ctx.scale(1 / k, 1 / k);
	ctx.beginPath();
	const half = locatorSize / 2 + 5;
	for (let corner = 0; corner < 4; corner++) {
		ctx.moveTo(half - 8, half);
		ctx.lineTo(half, half);
		ctx.lineTo(half, half - 8);
		ctx.rotate(Math.PI / 2);
	}
	ctx.lineWidth = 4;
	ctx.strokeStyle = '#08101e';
	ctx.stroke();
	ctx.lineWidth = 2;
	ctx.strokeStyle = '#ffe3a3';
	ctx.stroke();
	ctx.restore();
}

type Selection = { box: number[]; rings?: Float32Array[] };

export function focusTransform({ box, rings }: Selection, width: number, height: number, limits: Limits) {
	const [x0, y0, x1, y1] = box;
	const k = focusScale(box, width, height, limits, rings && polygonArea(rings));
	return zoomIdentity.translate((width - k * (x0 + x1)) / 2, (height - k * (y0 + y1)) / 2).scale(k);
}

export function interpolateSelection(fromRings: Float32Array[], toRings: Float32Array[], t: number): Selection {
	if (t <= 0) return { box: bounds(fromRings), rings: fromRings };
	if (t >= 1) return { box: bounds(toRings), rings: toRings };
	const rings = fromRings.map((a, i) => {
		const b = toRings[i];
		const out = new Float32Array(a.length);
		for (let j = 0; j < a.length; j++) out[j] = a[j] + (b[j] - a[j]) * t;
		return out;
	});
	return { box: bounds(rings), rings };
}

export function interpolateBoxes(fromBoxes: number[][], toBoxes: number[][], t: number): number[] {
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (let i = 0; i < fromBoxes.length; i++) {
		const a = fromBoxes[i], b = toBoxes[i];
		x0 = Math.min(x0, a[0] + (b[0] - a[0]) * t);
		y0 = Math.min(y0, a[1] + (b[1] - a[1]) * t);
		x1 = Math.max(x1, a[2] + (b[2] - a[2]) * t);
		y1 = Math.max(y1, a[3] + (b[3] - a[3]) * t);
	}
	return [x0, y0, x1, y1];
}

// The products of camera scale and point position must interpolate on screen.
// With a linearly varying zoom k, the destination contributes progress * end.k / k
// before the camera transform. Every visible pair of endpoints stays in view.
export function motionFrame(start: ZoomTransform, end: ZoomTransform, progress: number) {
	if (progress <= 0) return { transform: start, fraction: 0 };
	if (progress >= 1) return { transform: end, fraction: 1 };
	const mix = (a: number, b: number) => (1 - progress) * a + progress * b;
	const k = mix(start.k, end.k);
	const transform = zoomIdentity.translate(mix(start.x, end.x), mix(start.y, end.y)).scale(k);
	return { transform, fraction: progress * end.k / k };
}

// The city has three views. A reversal retraces the same borders. For a third
// destination, go via the nearer endpoint so we only follow checked paths.
export function nextSegment(from: string, to: string, t: number, destination: string) {
	if (t === 1) return { from: to, to: destination, t: 0 };
	if (t === 0 || from === to) return { from, to: destination, t: 0 };
	if (destination !== to && (destination === from || t <= 0.5)) {
		return { from: to, to: from, t: 1 - t };
	}
	return { from, to, t };
}

export function mapZoom(canvas: HTMLCanvasElement, limits: Limits, reduced: boolean, redraw: (t: ZoomTransform) => void) {
	const behavior = zoom<HTMLCanvasElement, unknown>()
		.scaleExtent([1, limits.max])
		.duration(reduced ? 0 : 250)
		.wheelDelta(wheelDelta)
		.filter(zoomGesture)
		.on('zoom', (event) => redraw(event.transform));
	const element = select(canvas).call(behavior);
	const scale = (k: number) => {
		element.interrupt();
		if (reduced) element.call(behavior.scaleBy, k);
		else element.transition().duration(250).call(behavior.scaleBy, k);
	};
	const move = (target: ZoomTransform, duration: number) => {
		element.interrupt();
		if (!duration || reduced) element.call(behavior.transform, target);
		else element.transition().duration(duration).call(behavior.transform, target);
	};
	const actions: Record<string, () => void> = {
		'+': () => scale(1.8),
		'-': () => scale(1 / 1.8),
		'0': () => move(zoomIdentity, 400),
	};
	document.getElementById('zoom-in')!.addEventListener('click', actions['+']);
	document.getElementById('zoom-out')!.addEventListener('click', actions['-']);
	document.getElementById('zoom-reset')!.addEventListener('click', actions['0']);
	const directions: Record<string, [number, number]> = {
		ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
	};
	canvas.addEventListener('keydown', (event) => {
		if (event.altKey || event.metaKey || event.ctrlKey || canvas.tabIndex < 0) return;
		const key = event.key === '=' ? '+' : event.key;
		if (Object.hasOwn(actions, key)) actions[key]();
		else if (Object.hasOwn(directions, key)) {
			const [x, y] = directions[key];
			const step = 60 / element.property('__zoom').k;
			element.interrupt().call(behavior.translateBy, x * step, y * step);
		} else return;
		event.preventDefault();
	});

	const framing = (selection: Selection) => focusTransform(selection, canvas.clientWidth, canvas.clientHeight, limits);
	return {
		resize(width: number, height: number) {
			behavior.extent([[0, 0], [width, height]]).translateExtent([[0, 0], [width, height]]);
			element.interrupt().property('__zoom', zoomIdentity);
		},
		focus(selection: Selection, duration: number) {
			move(framing(selection), duration);
		},
		follow(selection: Selection | null) {
			if (!selection) return null;
			const end = framing(selection);
			const start: ZoomTransform = element.interrupt().property('__zoom');
			let previous = start;
			return (progress: number) => {
				const frame = motionFrame(start, end, progress);
				// A reader panning, zooming or resizing takes over the camera.
				if (element.property('__zoom') !== previous) return { fraction: frame.fraction, transform: null };
				previous = frame.transform;
				element.property('__zoom', previous);
				return frame;
			};
		},
	};
}
