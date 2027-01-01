// Build time only. The illustration and the comparison use the same borders as the interactive map.
import { geoPath, group, sum } from 'd3';
import { merge } from 'topojson-client';
import mexico from './assets/cartogram/mexico.topo.json';

const groups = group(mexico.objects.municipios.geometries, (g) => g.properties.state);
const people = { ...mexico, ...mexico.cartogram };

export const states = Array.from(groups, ([id, places]) => ({
	id,
	population: sum(places, (g) => g.properties.population),
	land: merge(mexico as any, places as any),
	people: merge(people as any, places as any),
}));

export const paras = mexico.objects.municipios.geometries.find((g) => g.properties.id === '19040')!.properties;
const chihuahua = states.find((s) => s.id === '08')!;
const edomex = states.find((s) => s.id === '15')!;
// Coordinates in the file are already Albers equal-area, in metres.
const path = geoPath(null);
export const comparison = {
	chihuahua: chihuahua.population.toLocaleString('en-US'),
	edomex: edomex.population.toLocaleString('en-US'),
	areaRatio: Math.round(path.area(chihuahua.land) / path.area(edomex.land)),
	peopleRatio: (edomex.population / chihuahua.population).toFixed(1),
};

export const alt = 'Mexico by land on the left and 2020 population on the right. Chihuahua in gold shrinks and Estado de México in turquoise grows.';
