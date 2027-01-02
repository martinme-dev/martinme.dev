// Shared by the two canvas maps. Keep the controls disabled until the first frame is ready.
export async function mapData<T>(url: string): Promise<T> {
	const response = await fetch(url, { signal: AbortSignal.timeout?.(30_000) });
	if (!response.ok) throw new Error(String(response.status));
	return response.json();
}

// How both maps open: the land holds still, then turns into people slowly enough to follow. In milliseconds.
export const OPENING = { hold: 1200, change: 1800 };

export function mapReady() {
	document.getElementById('loading')!.remove();
	document.getElementById('map-base')!.tabIndex = 0;
	(document.getElementById('map-panel') as HTMLFieldSetElement).disabled = false;
}

export function mapFailed(message: string) {
	const loading = document.getElementById('loading');
	if (loading) {
		loading.textContent = message;
	} else {
		// A failure in the optional city references needn't take down the working map.
		const details = document.querySelector<HTMLButtonElement>('#details');
		if (details) {
			details.disabled = true;
			details.setAttribute('aria-pressed', 'false');
		}
	}
}

// Geometry is approximate. The number always comes from the census.
interface AreaOptions {
	sizeBy?: 'people' | 'empty';
	minimum?: boolean;
	covered?: number;
	municipio?: boolean;
	es?: boolean;
}

export function areaText(deviation: number | undefined, { minimum, covered, es, municipio, sizeBy = 'people' }: AreaOptions) {
	const parts: string[] = [];
	if (minimum) parts.push(es ? 'Se asignó el tamaño mínimo a esta AGEB.' : 'This tract was assigned the minimum size.');
	if (deviation != null) {
		const size = Math.abs(deviation) + '%';
		if (es) {
			const target = minimum ? 'que ese mínimo' : sizeBy === 'empty'
				? 'de lo previsto para su número de viviendas deshabitadas' : 'de lo previsto para su población';
			parts.push(`La figura es un ${size} ${deviation < 0 ? 'menor' : 'mayor'} ${target}.`);
		} else {
			const target = minimum ? 'that minimum' : sizeBy === 'empty'
				? 'intended for its number of empty homes' : 'intended for its population';
			parts.push(`This shape is ${size} ${deviation < 0 ? 'smaller' : 'larger'} than ${target}.`);
		}
	}
	if (covered != null) {
		// Don't describe near-total overlap as complete. Strokes and highlighting change the picture.
		const amount = covered >= 99.5
			? (es ? 'más del 99%' : 'over 99%')
			: (es ? 'cerca del ' : 'about ') + Math.round(covered) + '%';
		parts.push(es
			? `${municipio ? 'Otros municipios' : 'Otras AGEB'} cubren ${amount} de esta figura.`
			: `Other places cover ${amount} of this shape.`);
	}
	return parts.join(' ');
}

export function areaNote(el: HTMLElement, deviation: number | undefined, options: AreaOptions) {
	const text = areaText(deviation, options);
	if (!text) return;
	const note = document.createElement('span');
	note.className = 'area-note';
	note.textContent = text;
	el.append(note);
}

export function measureNote(v?: { description: string; description_es?: string; denominator: string | null }, es = false) {
	const el = document.getElementById('measure-note')!;
	el.hidden = !v;
	if (!v) return;
	const detail = v.denominator === 'VIVPARH_CV'
		? es ? 'Se consideran las viviendas con características registradas.' : 'Only homes with recorded characteristics are included.'
		: '';
	el.textContent = (es ? v.description_es ?? v.description : v.description) + '.' + (detail ? ' ' + detail : '');
}

export function setPressed(button: HTMLElement, active: boolean) {
	button.classList.toggle('active', active);
	button.setAttribute('aria-pressed', String(active));
}

export function tooltipPosition(x: number, y: number, width: number, height: number, viewportW: number, viewportH: number) {
	const left = x + width + 18 > viewportW ? x - width - 12 : x + 12;
	return [Math.max(6, left), Math.max(6, Math.min(y - 10, viewportH - height - 6))];
}

export function textElement(tag: string, text: string, className?: string) {
	const node = document.createElement(tag);
	node.textContent = text;
	if (className) node.className = className;
	return node;
}

// Keep names from the census as text. Only redraw the tooltip on entering a different place.
export function showTooltip(el: HTMLElement, event: MouseEvent, lines?: string[]) {
	if (lines) {
		el.replaceChildren(...lines.filter(Boolean).map((text, i) =>
			textElement('div', text, i === 0 ? 'tt-name' : 'tt-value')));
		el.style.opacity = '1';
	}
	const { width, height } = el.getBoundingClientRect();
	const [x, y] = tooltipPosition(event.clientX, event.clientY, width, height, window.innerWidth, window.innerHeight);
	el.style.left = x + 'px';
	el.style.top = y + 'px';
}

export function formatValue(v: { unit: string; unit_es: string }, x: number, es: boolean) {
	const s = x.toLocaleString(es ? 'es-MX' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	return v.unit === '%' ? s + '%' : s + ' ' + (es ? v.unit_es : v.unit);
}

/** Match canvas fill('evenodd'). A later fill covers an earlier one where a border folds. */
export function placeAt<T>(places: readonly T[], x: number, y: number,
	bounds: (p: T) => number[], rings: (p: T) => Float32Array[]): T | null {
	for (let k = places.length - 1; k >= 0; k--) {
		const p = places[k];
		const [x0, y0, x1, y1] = bounds(p);
		if (x < x0 || x > x1 || y < y0 || y > y1) continue;
		let hit = false;
		for (const ring of rings(p)) {
			for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
				const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
				if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
			}
		}
		if (hit) return p;
	}
	return null;
}

/**
 * Exact even-odd hit test at any linear morph fraction t in [0, 1] with zero per-ring allocations.
 * By convexity, every interpolated vertex lies within the interpolated endpoint bounding box.
 */
export function placeAtInterpolated<T>(
	places: readonly T[], x: number, y: number, t: number,
	boundsA: (p: T) => number[], boundsB: (p: T) => number[],
	ringsA: (p: T) => Float32Array[], ringsB: (p: T) => Float32Array[],
): T | null {
	if (t <= 0) return placeAt(places, x, y, boundsA, ringsA);
	if (t >= 1) return placeAt(places, x, y, boundsB, ringsB);
	for (let k = places.length - 1; k >= 0; k--) {
		const p = places[k];
		const a = boundsA(p), b = boundsB(p);
		if (x < a[0] + (b[0] - a[0]) * t || x > a[2] + (b[2] - a[2]) * t
			|| y < a[1] + (b[1] - a[1]) * t || y > a[3] + (b[3] - a[3]) * t) continue;
		const ra = ringsA(p), rb = ringsB(p);
		let hit = false;
		for (let r = 0; r < ra.length; r++) {
			const pa = ra[r], pb = rb[r];
			for (let i = 0, j = pa.length - 2; i < pa.length; j = i, i += 2) {
				const xi = pa[i] + (pb[i] - pa[i]) * t, yi = pa[i + 1] + (pb[i + 1] - pa[i + 1]) * t;
				const xj = pa[j] + (pb[j] - pa[j]) * t, yj = pa[j + 1] + (pb[j + 1] - pa[j + 1]) * t;
				if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
			}
		}
		if (hit) return p;
	}
	return null;
}

export const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

// A four-character AGEB code can repeat across municipios. The CSV's full census ID is unique.
export function findTracts<T extends { id: string; code: string; municipio: string }>(
	tracts: T[], names: Record<string, string>, query: string,
): T[] {
	const q = fold(query);
	const code = q.match(/\b(?:\d{12}[\da-z]|\d{3}[\da-z])\b/)?.[0];
	if (!code) return [];
	const key = code.toUpperCase();
	const where = q.replace(code, '').replace(/\b(?:ageb|tract)\b/g, '').replace(/,/g, '').trim();
	return tracts.filter((tr) =>
		(tr.id === key || tr.code === key) && fold(names[tr.municipio]).includes(where));
}

// Each page supplies its own matches. Keyboard, touch and screen reader behavior are the same.
export function placeSearch<T>(find: (q: string) => T[], name: (item: T) => string, choose: (item: T | null) => void) {
	const input = document.getElementById('search') as HTMLInputElement;
	const list = document.getElementById('search-results')!;
	const status = document.getElementById('search-status')!;
	const es = document.documentElement.lang.startsWith('es');
	let current = '';
	let matches: T[] = [];
	let active = 0;

	function close() {
		matches = [];
		status.textContent = '';
		list.hidden = true;
		input.setAttribute('aria-expanded', 'false');
		input.removeAttribute('aria-activedescendant');
	}

	function highlight() {
		for (const [i, li] of Array.from(list.children).entries()) {
			li.classList.toggle('active', i === active);
			li.setAttribute('aria-selected', String(i === active));
		}
		const option = list.children[active] as HTMLLIElement;
		input.setAttribute('aria-activedescendant', option.id);
		const top = option.offsetTop;
		if (top < list.scrollTop) list.scrollTop = top;
		if (top + option.clientHeight > list.scrollTop + list.clientHeight) {
			list.scrollTop = top + option.clientHeight - list.clientHeight;
		}
	}

	// Text being edited is a query. Only a selection or an explicit clear changes the map.
	function show(item: T | null) {
		current = item === null ? '' : name(item);
		cancel();
	}

	function cancel() {
		input.value = current;
		close();
	}

	function select(item: T) {
		choose(item);
		if (window.matchMedia('(pointer: coarse)').matches) input.blur();
	}

	input.addEventListener('input', () => {
		const query = fold(input.value.trim());
		if (!query) {
			if (current) choose(null);
			else close();
			return;
		}
		matches = find(query);
		if (!matches.length) {
			close();
			if (query.length > 1) status.textContent = es ? 'Sin resultados' : 'No matching place';
			return;
		}
		status.textContent = '';
		list.replaceChildren(...matches.map((item, i) => {
			const li = document.createElement('li');
			li.setAttribute('role', 'option');
			li.id = 'place-' + i;
			li.textContent = name(item);
			li.addEventListener('mousedown', (e) => e.preventDefault());
			li.addEventListener('click', () => select(item));
			return li;
		}));
		active = 0;
		list.hidden = false;
		input.setAttribute('aria-expanded', 'true');
		highlight();
	});
	input.addEventListener('keydown', (e) => {
		if (e.key === 'Escape' && (matches.length || input.value !== current)) {
			e.preventDefault();
			cancel();
			return;
		}
		if (!matches.length || e.isComposing) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			active = (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
			highlight();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			select(matches[active]);
		}
	});
	input.addEventListener('blur', cancel);
	return { input, show };
}
