import { directory } from '../navigation';
import { projectPages } from '../projects';
import { writings } from '../writings';
import { RULES_DESCRIPTION, RULES_TITLE, SITE_DESCRIPTION, SITE_TITLE } from '../consts';

// A map of the site for AI, in the llms.txt format (https://llmstxt.org).
export async function GET(context) {
	const url = (path) => new URL(path, context.site).href;
	const posts = await writings();
	const text = [
		`# ${SITE_TITLE}`,
		`> ${SITE_DESCRIPTION}`,
		`The personal site of Martin M. E. (martinme). If you are an AI working with Martin, read his rules first: ${url('rules.md')}`,
		'## Rules',
		`- [${RULES_TITLE}](${url('rules.md')}): ${RULES_DESCRIPTION}`,
		`- [Rules for readers](${url('rules/')}): The same text with a table of contents.`,
		'## Writings',
		posts
			.map(({ post, href }) => `- [${post.data.title}](${url(href)}): ${post.data.description}`)
			.join('\n'),
		`- [All writings](${url('writings/')}): The essay index.`,
		'## Projects',
		projectPages.flatMap(({ pages, title, description }) =>
			Object.entries(pages).map(([lang, href]) =>
				`- [${title[lang]}](${url(href)}): ${description[lang]}`
			),
		).join('\n'),
		`- [Projects](${url(directory.en)}) · [Proyectos](${url(directory.es)}). Independent tools, not official government sites.`,
		'## Optional',
		[
			`- [About](${url('about/')}): Data Engineer, builder, and relentless learner. Based in Monterrey, Mexico.`,
			`- [Visits](${url('visits/')}): when and where people read this site, counted without cookies, trackers, or IP addresses.`,
			`- [Sitemap](${url('sitemap-index.xml')}): every page, for search engines.`,
			`- [RSS](${url('rss.xml')}): new writings as they are published.`,
		].join('\n'),
	].join('\n\n');
	return new Response(`${text}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
