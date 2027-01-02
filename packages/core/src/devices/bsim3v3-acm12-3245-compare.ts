import { readFileSync } from 'node:fs';
import { simulate } from '../simulate.js';

const reference = JSON.parse(readFileSync(new URL('./bsim3v3-acm12-3245.ngspice.json', import.meta.url), 'utf8')) as {
  cases: { name: string; deck: string; currents: number[]; sweepDeck: string; sweep: { voltage: number; currents: number[] }[] }[];
};
const errors: number[] = [];
const relativeErrors: number[] = [];
const losses: string[] = [];
let opPoints = 0;
let sweepPoints = 0;
let maxKclA = 0;
const samples: { name: string; source: string; actual: number; expected: number }[] = [];
function compare(name: string, actual: number, expected: number): void {
  const error = Math.abs(actual - expected);
  errors.push(error);
  if (expected !== 0) relativeErrors.push(error / Math.abs(expected));
  if (!Number.isFinite(error) || error > 1e-12 + 2e-5 * Math.abs(expected)) losses.push(`${name}: ${actual} vs ${expected}`);
}
async function main(): Promise<void> {
for (const item of reference.cases) {
  const op = await simulate(item.deck);
  maxKclA = Math.max(maxKclA, Math.abs(['VD', 'VG', 'VS', 'VB'].reduce((sum, source) => sum + op.dc!.current(source), 0)));
  if (['n-b0.25-calc1-explicit-t60-m3', 'p-b0.25-calc0-partial-t27-m1'].includes(item.name)) {
    for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) samples.push({ name: item.name, source, actual: op.dc!.current(source), expected: item.currents[i] });
  }
  for (const [i, source] of ['VD', 'VG', 'VS', 'VB'].entries()) compare(`${item.name} OP ${source}`, op.dc!.current(source), item.currents[i]);
  opPoints++;
  const sweep = (await simulate(item.sweepDeck)).dcSweep!;
  if (sweep.sweepValues.length !== item.sweep.length) throw new Error(`${item.name}: sweep length mismatch`);
  for (const [i, point] of item.sweep.entries()) {
    maxKclA = Math.max(maxKclA, Math.abs(['VD', 'VG', 'VS', 'VB'].reduce((sum, source) => sum + sweep.current(source)[i], 0)));
    if (Math.abs(sweep.sweepValues[i] - point.voltage) > 1e-12) throw new Error(`${item.name}: sweep alignment mismatch`);
    for (const [j, source] of ['VD', 'VG', 'VS', 'VB'].entries()) compare(`${item.name} ${point.voltage} ${source}`, sweep.current(source)[i], point.currents[j]);
    sweepPoints++;
  }
}
const rms = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
console.log(JSON.stringify({ opPoints, sweepPoints, currentComparisons: errors.length, relativeNonzeroCount: relativeErrors.length, maxAbsoluteA: Math.max(...errors), rmsAbsoluteA: rms(errors), maxRelative: Math.max(...relativeErrors), rmsRelative: rms(relativeErrors), maxKclA, samples, losses }, null, 2));
if (losses.length || maxKclA > 1e-12) process.exitCode = 1;
}
void main();
