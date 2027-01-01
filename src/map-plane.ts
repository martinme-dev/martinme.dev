import { geoIdentity } from 'd3';
import { bounds, stitch } from './map-geometry.ts';

// All the maps are already planar. Reflection, uniform scale and translation
// send a bounding box to a bounding box, so only two corners determine the fit.
export function fitPlane(arcs: Float64Array[], width: number, height: number, pad = 8) {
	const [x0, y0, x1, y1] = bounds(arcs);
	const fit = geoIdentity().reflectY(true).fitExtent([[pad, pad], [width - pad, height - pad]], {
		type: 'MultiPoint', coordinates: [[x0, y0], [x1, y1]],
	});
	const k = fit.scale(), [dx, dy] = fit.translate();
	function project(points: Float64Array) {
		const out = new Float32Array(points.length);
		for (let i = 0; i < points.length; i += 2) {
			out[i] = points[i] * k + dx;
			out[i + 1] = points[i + 1] * -k + dy;
		}
		return out;
	}
	// Neighbours, their outlines and larger regions reuse the same rounded coordinates.
	const lines = arcs.map(project);
	const ring = (indices: number[]) => stitch(lines, indices, Float32Array);
	return { fit, lines, ring };
}
