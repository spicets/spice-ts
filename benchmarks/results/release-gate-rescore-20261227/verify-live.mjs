import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { summarize } from './summary.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const report = read('./report.json');
const summary = read('./summary.json');
const states = new Map();
for (const { issue } of summary.gaps) {
  if (!states.has(issue)) {
    const response = JSON.parse(execFileSync('gh', ['issue', 'view', String(issue), '--repo', 'spicets/spice-ts', '--json', 'number,state'], { encoding: 'utf8' }));
    if (response.number !== issue) throw new Error(`unexpected issue ${response.number}`);
    states.set(issue, response.state);
  }
}
const actual = summarize(report.rows, summary.gaps.map(gap => ({ ...gap, state: states.get(gap.issue) })));
if (JSON.stringify(actual) !== JSON.stringify(summary.counts)) throw new Error('counts do not reconcile');
console.log(`Verified ${summary.gaps.length} losses and ${states.size} live open issues`);
