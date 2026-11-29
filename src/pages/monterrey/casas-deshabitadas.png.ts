import type { APIRoute } from 'astro';
import { geoIdentity, geoPath } from 'd3';
import sharp from 'sharp';
import { feature, mesh } from 'topojson-client';
import topo from '../../assets/monterrey/empty-homes.topo.json';
import { HATCH, fill } from '../../empty-homes';

// The link preview (WhatsApp, X, Facebook): the map itself at 1200×630, drawn from the same data at build time.
// No text in the image (fonts differ between machines); the page title and description carry the words.
const W = 1200;
const H = 630;
// The dense core fills the frame; outlying towns are cropped.
const CORE = ['006', '018', '019', '021', '026', '031', '039', '046', '048'];

export const GET: APIRoute = async () => {
	const tracts = feature(topo as any, (topo as any).objects.tracts) as any;
	const core = { type: 'FeatureCollection', features: tracts.features.filter((f: any) => CORE.includes(f.properties.mun)) };
	const projection = geoIdentity().reflectY(true);
	const [[x0, y0], [x1, y1]] = geoPath(projection).bounds(core as any);
	const k = Math.max(W / (x1 - x0), H / (y1 - y0)); // cover the frame, not fit inside it
	projection.scale(k).translate([W / 2 - (k * (x0 + x1)) / 2, H / 2 - (k * (y0 + y1)) / 2]);
	const path = geoPath(projection);

	const fills = tracts.features.map((f: any) => `<path d="${path(f)}" fill="${fill(f.properties)}"/>`).join('');
	const borders = path(mesh(topo as any, (topo as any).objects.municipios) as any);
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
		<defs><pattern id="${HATCH.slice(5, -1)}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
			<rect width="5" height="5" fill="#1a2030"/><line x1="0" y1="0" x2="0" y2="5" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
		</pattern></defs>
		<rect width="${W}" height="${H}" fill="#0a0f1e"/>
		<g stroke="#0e1322" stroke-width="0.6">${fills}</g>
		<path d="${borders}" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="1.2"/>
	</svg>`;
	const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
