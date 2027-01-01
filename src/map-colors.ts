import { interpolateInferno, interpolateYlGnBu, scaleSequential, scaleSequentialLog } from 'd3';

export const NO_DATA = '#3b4150';

// Moving from dark to light has the same meaning on both maps and in the key.
// Stop short of both ends so dark places stand out against the night sky.
export const rateScale = (domain: number[]) =>
	scaleSequential((t) => interpolateYlGnBu(0.94 - 0.88 * t)).domain(domain).clamp(true);

export const countScale = (domain: number[]) =>
	scaleSequentialLog((t) => interpolateInferno(0.18 + 0.78 * t)).domain(domain).clamp(true);
