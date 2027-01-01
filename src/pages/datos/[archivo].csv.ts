import type { APIRoute } from 'astro';
import { downloads } from '../../census-files';

export function getStaticPaths() {
	return downloads().map(({ name, body }) => ({ params: { archivo: name }, props: { body } }));
}

export const GET: APIRoute = ({ props }) => new Response(props.body, {
	headers: { 'Content-Type': 'text/csv; charset=utf-8' },
});
