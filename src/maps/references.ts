// A reference may have a different position in each view, but it must keep
// the same point sequence. Check the optional file before drawing any of it.
export type References = typeof import('../assets/monterrey-cartogram/basemap.json');
type Layer = keyof References['scales'];

export function referenceLayers(file: References, shapes: readonly string[]) {
	const layers = shapes.map((shape) => {
		if (!Object.hasOwn(file.scales, shape)) throw new Error(`Missing reference layer ${shape}`);
		return shape as Layer;
	});
	const paths = [...file.rivers, ...file.avenues];
	const labels = [...file.places, ...Object.values(file.municipios)];
	for (const layer of layers) {
		const scale = file.scales[layer];
		const anchors = file.anchors[layer];
		if (!Number.isFinite(scale) || scale <= 0 || anchors.length % 2 ||
			anchors.length !== file.anchors.land.length || !anchors.every(Number.isFinite)) {
			throw new Error(`Invalid terrain anchors or scale in ${layer}`);
		}
		for (const point of labels) {
			if (point[layer]?.length !== 2 || !point[layer].every(Number.isFinite)) {
				throw new Error(`Missing label coordinates in ${layer}`);
			}
		}
		for (const { name, lines } of paths) {
			const parts = lines[layer];
			if (!parts?.length || parts.length !== lines.land.length || parts.some((part, i) =>
				part.length < 4 || part.length % 2 || part.length !== lines.land[i].length || !part.every(Number.isFinite))) {
				throw new Error(`Mismatched points for ${name} in ${layer}`);
			}
		}
	}
	return layers;
}

export function decodeLine(run: number[], step: number) {
	const out: number[][] = [];
	for (let i = 0, x = 0, y = 0; i < run.length; i += 2) {
		out.push([(x += run[i]) * step, (y += run[i + 1]) * step]);
	}
	return out;
}
