// Writes the small copy of the Mexico map that the page downloads.
// Run it after mexico.topo.json changes: node scripts/cartogram/pack.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { pack } from '../../src/map-pack.ts';

const file = (kind: string) => new URL(`../../src/assets/cartogram/mexico.${kind}.json`, import.meta.url);
writeFileSync(file('packed'), JSON.stringify(pack(JSON.parse(readFileSync(file('topo'), 'utf8')))));
