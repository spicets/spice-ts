import { readFileSync } from 'node:fs';
import { simulate } from '../../../packages/core/src/simulate.js';

const reference = JSON.parse(readFileSync('benchmarks/reference/mos1-noise-temperature/reference.json', 'utf8')) as {
  cases: Array<{ polarity: string; nlev: number; setting: string; deck: string; frequencies: number[]; output: number[]; input: number[] }>;
};
async function main() {
let sum = 0;
let count = 0;
let maximum = 0;
let worst = '';
for (const c of reference.cases) {
  const noise = (await simulate(c.deck)).noise!;
  for (const [name, actual, expected] of [['output', noise.outputNoiseDensity, c.output], ['input', noise.inputNoiseDensity, c.input]] as const) {
    actual.forEach((value, i) => {
      const error = Math.abs(value - expected[i]) / Math.max(Math.abs(expected[i]), 1e-30);
      sum += error * error;
      count++;
      if (error > maximum) {
        maximum = error;
        worst = `${c.polarity} NLEV=${c.nlev} ${c.setting} ${name} ${c.frequencies[i]} Hz actual=${value} expected=${expected[i]}`;
      }
    });
  }
}
console.log(JSON.stringify({ cases: reference.cases.length, count, maximum, rms: Math.sqrt(sum / count), worst }, null, 2));
if (maximum > 0.01) process.exitCode = 1;
}
void main();
