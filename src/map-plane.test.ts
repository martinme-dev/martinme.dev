import assert from 'node:assert/strict';
import { it } from 'node:test';
import { geoIdentity, group, polygonArea as area } from 'd3';
import { feature, merge, mergeArcs } from 'topojson-client';
import { decodeArcs, polygonArea, project, ringsOf, stitch, type Territory } from './map-geometry.ts';
import { fitPlane } from './map-plane.ts';
import country from './assets/cartogram/mexico.topo.json' with { type: 'json' };
import city from './assets/monterrey-cartogram/monterrey.topo.json' with { type: 'json' };

const rings = (g: Territory) => g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();

// The slower reference fit sees every point of every polygon. Use the source
// topology library to decode, join and dissolve borders independently.
for (const [scope, land, places, views] of [
	['Mexico', country, country.objects.municipios, { land: country, people: country.cartogram }],
	['Monterrey', city, city.objects.tracts, { land: city, ...city.shapes }],
] as const) {
	for (const [view, shape] of Object.entries(views)) {
		it(`reproduces every outline in ${scope} by ${view} from shared projected arcs`, () => {
			const topo = { ...land, arcs: shape.arcs, transform: shape.transform };
			const reference = feature(topo, places);
			const arcs = decodeArcs(shape, land);
			const [w, h] = scope === 'Mexico' ? [362, 308] : [674, 320];
			const plane = fitPlane(arcs, w, h);
			const fit = geoIdentity().reflectY(true).fitExtent([[8, 8], [w - 8, h - 8]], reference);
			function compare(indices: number[][], geometry: Territory) {
				const paths = rings(geometry);
				assert.equal(paths.length, indices.length);
				for (const [i, ring] of paths.entries()) assert.deepEqual(plane.ring(indices[i]), project(fit, ring));
				if (view === 'land') {
					const raw = indices.map((ring) => stitch(arcs, ring, Float64Array));
					const expected = paths.reduce((sum, r) => sum + area(r as [number, number][]), 0);
					assert.equal(polygonArea(raw), Math.abs(expected));
				}
			}
			places.geometries.forEach((g, i) => compare(ringsOf(g), reference.features[i].geometry));
			if (scope === 'Mexico') {
				const municipios = country.objects.municipios.geometries;
				for (const geoms of group(municipios, (g: (typeof municipios)[number]) => g.properties.state).values()) {
					compare(mergeArcs(land, geoms).arcs.flat(), merge(topo, geoms));
				}
			}
		});
	}
}
