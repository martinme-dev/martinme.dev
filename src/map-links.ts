// National URLs have five-digit municipio IDs. The metro map uses the last three.
// Build this small lookup from the two actual exports. Keep the other map's data off the wire.
interface Measures { variables: { id: string }[]; ids: string[] }

export function commonPlaces(country: Measures, city: Measures & { municipios: Record<string, string> }) {
	const metros = new Set(city.ids.map((id) => id.slice(0, 5)));
	const codes = country.ids.filter((id) => metros.has(id));
	const short = new Set(codes.map((id) => id.slice(2)));
	if (codes.length !== metros.size || codes.length !== short.size ||
		short.size !== Object.keys(city.municipios).length || Object.keys(city.municipios).some((m) => !short.has(m))) {
		throw new Error('The maps disagree about which municipios are in the metro area');
	}
	const national = new Set(country.variables.map((v) => v.id));
	const measures = city.variables.map((v) => v.id).filter((id) => national.has(id));
	return { codes, measures };
}

type Shared = ReturnType<typeof commonPlaces>;

// Only offer a comparison when the same measure exists at both scales.
export function companionQuery(shared: Shared, from: 'country' | 'city', m: string | null, color: string, land: boolean) {
	if (!m || !shared.measures.includes(color)) return null;
	const code = shared.codes.find((id) => (from === 'country' ? id : id.slice(2)) === m);
	if (!code) return null;
	const params = new URLSearchParams();
	if (land) params.set(from === 'country' ? 'shape' : 'view', from === 'country' ? 'land' : 'normal');
	params.set('color', color);
	params.set('m', from === 'country' ? code.slice(2) : code);
	return params;
}

// Only a known view belongs in the language link. Never carry free text or a local path.
export function syncHousingLanguage() {
	const a = document.querySelector<HTMLAnchorElement>('#lang-switch')!;
	const path = a.getAttribute('href')!.split('#')[0];
	const hash = location.hash;
	a.href = path + (/^#(?:municipios|porcentaje|datos|mapa|ageb|m-\d{3}|ageb-19\d{10}[\dA-Z])$/.test(hash) ? hash : '');
}

export function saveHousingView(fragment: string) {
	history.replaceState(null, '', fragment);
	syncHousingLanguage();
}

export function copyLink(button: HTMLElement, address: () => string) {
	const es = document.documentElement.lang === 'es';
	const original = button.textContent;
	let timeout: ReturnType<typeof setTimeout>;
	button.addEventListener('click', async () => {
		const link = address();
		try {
			await navigator.clipboard.writeText(link);
			button.textContent = es ? '¡Copiado!' : 'Copied!';
		} catch {
			window.prompt(es ? 'Copia este enlace' : 'Copy this link', link);
		}
		clearTimeout(timeout);
		timeout = setTimeout(() => { button.textContent = original; }, 1500);
	});
}

export function parseStepParam(raw: string | null): number | null {
	if (!raw || !/^\d+$/.test(raw)) return null;
	const n = Number(raw);
	return n >= 0 && n <= 100 ? n : null;
}

export function parseCountryMorph(params: URLSearchParams): { view: 'cartogram' | 'normal'; t: number | null } {
	const step = parseStepParam(params.get('step'));
	if (step !== null) return { view: step < 50 ? 'normal' : 'cartogram', t: step / 100 };
	return { view: params.get('view') === 'normal' ? 'normal' : 'cartogram', t: null };
}

export function writeCountryMorph(params: URLSearchParams, view: 'cartogram' | 'normal', t: number, manual: boolean) {
	const pct = Math.round(t * 100);
	if (manual && pct > 0 && pct < 100) params.set('step', String(pct));
	else if (view === 'normal') params.set('view', 'normal');
}

export function parseCityMorph(params: URLSearchParams, shapeNames: readonly string[]): {
	from: string | null; to: string | null; t: number | null; targetShape: string;
} {
	const s = params.get('shape');
	const fallback = shapeNames.includes('people') ? 'people' : 'land';
	const defaultShape = s && shapeNames.includes(s) ? s : fallback;
	const step = parseStepParam(params.get('step'));
	const f = params.get('from');
	if (step !== null && step > 0 && step < 100 && f && shapeNames.includes(f) && f !== defaultShape) {
		const t = step / 100;
		return { from: f, to: defaultShape, t, targetShape: t < 0.5 ? f : defaultShape };
	}
	return { from: null, to: null, t: null, targetShape: defaultShape };
}

export function writeCityMorph(params: URLSearchParams, from: string, to: string, targetShape: string, t: number, manual: boolean) {
	const pct = Math.round(t * 100);
	if (manual && from !== to && pct > 0 && pct < 100) {
		params.set('from', from);
		params.set('shape', to);
		params.set('step', String(pct));
	} else if (targetShape !== 'people') {
		params.set('shape', targetShape);
	}
}

// The selection, copy button and language switch all describe the same view.
// File previews also have relative links, so preserve the bases as written.
export function mapLinks(from: 'country' | 'city') {
	const language = document.getElementById('lang-switch') as HTMLAnchorElement;
	const other = document.getElementById('other-map') as HTMLAnchorElement;
	const languageBase = language.getAttribute('href')!;
	const otherBase = other.getAttribute('href')!;
	const shared: Shared = JSON.parse(other.dataset.shared!);
	let latestHref = location.href;
	copyLink(document.getElementById('copy-link')!, () => latestHref);

	return (params: URLSearchParams, municipio: string | null) => {
		const query = params.size ? '?' + params : '';
		const next = query || location.pathname;
		latestHref = new URL(next, location.href).href;
		language.href = languageBase + query;
		const step = parseStepParam(params.get('step'));
		const land = step !== null && step > 0 && step < 100
			? (from === 'country' ? step < 50 : (step < 50 ? params.get('from') === 'land' : params.get('shape') === 'land'))
			: params.get('shape') === 'land' || params.get('view') === 'normal';
		const comparison = companionQuery(shared, from, municipio, params.get('color') ?? '', land);
		other.hidden = !comparison;
		if (comparison) other.href = otherBase + '?' + comparison;
		try {
			history.replaceState(null, '', next);
		} catch {
			// WebKit caps replaceState at 100 writes / 10 s; keep latestHref and links truthful.
		}
	};
}
