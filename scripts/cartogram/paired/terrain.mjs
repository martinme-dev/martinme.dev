// Match the renderer, including repeated junctions, decoding and anchor order.
// Pass the native Uint32 triples to the Python checker on the same machine.
import { Delaunay } from 'd3';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeArcs, terrainPoints } from '../../../src/map-geometry.ts';

const read = (name) => JSON.parse(readFileSync(join(process.argv[2], name), 'utf8'));
const city = read('monterrey.topo.json');
const { anchors, scales } = read('basemap.json');
const land = terrainPoints(decodeArcs(city), anchors.land, scales.land);
const { triangles } = new Delaunay(land);
process.stdout.write(Buffer.from(triangles.buffer, triangles.byteOffset, triangles.byteLength));
