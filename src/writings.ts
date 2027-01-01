import { getCollection } from 'astro:content';

// One order and one address for the essay pages, indexes and feeds.
export async function writings() {
	const posts = await getCollection('blog');
	return posts
		.sort((a, b) => b.data.pubDate.getTime() - a.data.pubDate.getTime() || a.id.localeCompare(b.id, 'en'))
		.map((post) => ({ post, href: `/writings/${post.id}/` }));
}
