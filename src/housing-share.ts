type Counts = { empty: number | null; homes: number | null };

export function shareOf({ empty, homes }: Counts) {
	return empty === null || !homes ? null : 100 * empty / homes;
}

// Match the census download. Work from the two counts to avoid rounding twice.
export function shareToTenth({ empty, homes }: Counts) {
	return empty === null || !homes ? null : Math.round(1000 * empty / homes) / 10;
}
