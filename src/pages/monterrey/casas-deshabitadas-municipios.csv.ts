import type { APIRoute } from 'astro';
import summary from '../../assets/monterrey/empty-homes.json';
import { municipioCSV } from '../../empty-homes';

export const GET: APIRoute = () => new Response(municipioCSV(summary), {
	headers: { 'Content-Type': 'text/csv; charset=utf-8' },
});
