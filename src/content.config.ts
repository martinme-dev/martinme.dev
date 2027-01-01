import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// A calendar date is midnight UTC. A precise publication time needs its zone.
const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).transform((value) => new Date(value));

const blog = defineCollection({
	loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
	schema: z.object({
		title: z.string(),
		description: z.string(),
		pubDate: date,
		updatedDate: date.optional(),
	}),
});

export const collections = { blog };
