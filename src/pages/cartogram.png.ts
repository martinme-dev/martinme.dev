import type { APIRoute } from 'astro';
import { geoIdentity, geoPath } from 'd3';
import sharp from 'sharp';
import { states } from '../mexico-states';

// A single small image for the homepage, shared links and readers without JavaScript.
// All type stays in HTML. Fit the full country in each half, with room to crop the top and bottom.
function draw(view: 'land' | 'people', x: number) {
	const country = { type: 'GeometryCollection' as const, geometries: states.map((s) => s[view]) };
	const projection = geoIdentity().reflectY(true).fitExtent([[x + 22, 126], [x + 578, 504]], country);
	const path = geoPath(projection).digits(1);
	return states.map((state) => {
		const fill = state.id === '08' ? '#ffc34a' : state.id === '15' ? '#56e5cd' : '#345274';
		return `<path d="${path(state[view])}" fill="${fill}" fill-rule="evenodd"/>`;
	}).join('');
}

export const GET: APIRoute = async () => {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
		<rect width="1200" height="630" fill="#0c1424"/>
		<g stroke="#0c1424" stroke-width="1.6" stroke-linejoin="round">
			${draw('land', 0)}${draw('people', 600)}
		</g>
	</svg>`;
	const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
