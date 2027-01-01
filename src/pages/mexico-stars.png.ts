import type { APIRoute } from 'astro';
import { geoIdentity, geoPath } from 'd3';
import { feature, mesh, merge } from 'topojson-client';
import sharp from 'sharp';
import mexico from '../assets/cartogram/mexico.topo.json';

// The cover uses the geographic borders. The star marks the municipio of Monterrey.
export const GET: APIRoute = async () => {
	const towns = mexico.objects.municipios;
	const country = merge(mexico as any, towns.geometries as any);
	const borders = mesh(mexico as any, towns as any, (a, b) => a.properties.state !== b.properties.state);
	const city = towns.geometries.find((g) => g.properties.id === '19039')!;
	const path = geoPath(geoIdentity().reflectY(true).fitExtent([[12, 10], [988, 652]], country)).digits(1);
	const [x, y] = path.centroid(feature(mexico as any, city as any));

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="993" viewBox="0 0 1000 662">
		<defs>
			<linearGradient id="land" x2=".25" y2="1">
				<stop stop-color="#84badd" stop-opacity=".46"/>
				<stop offset=".62" stop-color="#597faf" stop-opacity=".27"/>
				<stop offset="1" stop-color="#8bb1ce" stop-opacity=".43"/>
			</linearGradient>
			<radialGradient id="halo">
				<stop stop-color="#ffffdf"/>
				<stop offset=".06" stop-color="#ffdc8d" stop-opacity=".95"/>
				<stop offset=".22" stop-color="#ffba57" stop-opacity=".45"/>
				<stop offset="1" stop-color="#ffac39" stop-opacity="0"/>
			</radialGradient>
		</defs>
		<g stroke-linejoin="round" stroke-linecap="round">
			<path d="${path(country)}" fill="url(#land)" fill-rule="evenodd" stroke="#b5d4e8" stroke-width="1.9"/>
			<path d="${path(borders)}" fill="none" stroke="#a4c5e2" stroke-opacity=".66" stroke-width="1.45"/>
		</g>
		<g transform="translate(${x},${y})">
			<circle r="71" fill="url(#halo)"/>
			<path fill="#fff6d7" d="M0 -32 Q1 -2 22 0 Q1 2 0 32 Q-1 2 -22 0 Q-1 -2 0 -32Z"/>
		</g>
	</svg>`;
	const png = await sharp(Buffer.from(svg)).png({ palette: true, compressionLevel: 9 }).toBuffer();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
