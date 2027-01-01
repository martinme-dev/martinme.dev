// Exact values stay in the text. A decorative bar puts all the places on one zero-based scale.
export function comparisonChart(label: string, rows: [string, number][], format: (n: number) => string, percent: boolean) {
	const scale = percent ? 100 : Math.max(1, ...rows.map(([, n]) => n));
	const group = document.createElement('div');
	group.className = 'comparison';
	const title = document.createElement('p');
	title.textContent = label;
	const list = document.createElement('dl');
	for (const [name, n] of rows) {
		const row = document.createElement('div');
		const place = document.createElement('dt');
		place.textContent = name;
		const value = document.createElement('dd');
		value.textContent = format(n);
		row.style.setProperty('--share', (100 * n / scale) + '%');
		row.append(place, value);
		list.append(row);
	}
	group.append(title, list);
	return group;
}
