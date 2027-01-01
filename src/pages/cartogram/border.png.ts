import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { pair } from '../../border-example';
import { borderFrame } from '../../border-frame';

// Both endpoints come from the exact same coordinates as the interactive view.
function drawing(step: number, x: number) {
	const { shapes, edge, points } = borderFrame(pair, step);
	return `<g transform="translate(${x} 84) scale(1.1)" stroke-linejoin="round" stroke-width="2">
		<path d="${shapes[0]}" fill="#24577c" stroke="#a0d9ff"/>
		<path d="${shapes[1]}" fill="#215e57" stroke="#89d8bf"/>
		<path d="${edge}" fill="none" stroke="#ffe1a3" stroke-width="5"/>
		${points.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="5" fill="#ffe1a3" stroke="#081925"/>`).join('')}
	</g>`;
}

export const GET: APIRoute = async () => {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
		<rect width="1200" height="630" fill="#0c1424"/>
		${drawing(0, 32)}${drawing(100, 596)}
	</svg>`;
	const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toBuffer();
	return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
