import type { APIRoute } from 'astro';
import { geoIdentity, geoPath } from 'd3';
import { feature } from 'topojson-client';
import sharp from 'sharp';
import topo from '../assets/monterrey-cartogram/monterrey.topo.json';
import variables from '../assets/monterrey-cartogram/variables.json';
import { NO_DATA, rateScale } from '../map-colors';

// The same shape, measure and scale as the first city view, built again when its data changes.
export const GET: APIRoute = async () => {
	const people = { ...topo, ...topo.shapes.people };
	const tracts = feature(people as any, topo.objects.tracts as any) as any;
	const path = geoPath(geoIdentity().reflectY(true).fitExtent([[28, 28], [1172, 602]], tracts)).digits(1);
	const rates = new Map(variables.ids.map((id, i) => [id, variables.values.empty[i]]));
	const color = rateScale(variables.variables.find((v) => v.id === 'empty')!.domain);
	const paths = tracts.features.map((tract: any) => {
		const value = rates.get(tract.properties.id);
		if (value === undefined) throw new Error(`Missing tract ${tract.properties.id}`);
		return `<path d="${path(tract)}" fill="${value === null ? NO_DATA : color(value)}"/>`;
	});
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
		<rect width="1200" height="630" fill="#0c1424"/>
		<g fill-rule="evenodd" stroke="#0c1424" stroke-width="0.3">${paths.join('')}</g>
	</svg>`;
	const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
