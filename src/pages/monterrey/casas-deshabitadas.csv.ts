import type { APIRoute } from 'astro';
import csv from '../../assets/monterrey/casas-deshabitadas-ageb.csv?raw';

// The data at an address that does not change when the site is rebuilt, so a link to it keeps working.
export const GET: APIRoute = () => new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
