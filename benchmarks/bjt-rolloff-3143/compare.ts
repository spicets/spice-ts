// SPDX-License-Identifier: MIT
// Reproduce with: spice-heavy pnpm exec tsx benchmarks/bjt-rolloff-3143/compare.ts
// ngspice-47, Modified BSD: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
// Law: https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c#L88-L103
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

const coefficients = {
  absent: '', zero: 'TIKF1=0 TIKF2=0 TIKR1=0 TIKR2=0',
  tikf1: 'TIKF1=0.003', tikf2: 'TIKF2=0.00002',
  tikr1: 'TIKR1=0.003', tikr2: 'TIKR2=0.00002',
  combined: 'TIKF1=0.003 TIKF2=0.00002 TIKR1=0.003 TIKR2=0.00002',
};

async function main(): Promise<void> {
  assert.match(execFileSync('ngspice', ['--version'], { encoding: 'utf8' }), /ngspice-47\b/);
  const scratch = mkdtempSync(join(tmpdir(), 'bjt-3143-'));
  const records = [];
  const losses = [];
  let repeatWorst = 0;
  try {
    for (const polarity of ['NPN', 'PNP']) for (const mode of ['forward', 'reverse'])
      for (const temperature of [-20, 27, 100]) for (const [label, coeff] of Object.entries(coefficients))
        for (const analysis of ['op', 'dc']) {
          const sign = polarity === 'NPN' ? 1 : -1;
          const nodes = mode === 'forward' ? 'c b 0' : '0 b c';
          const deck = `BJT 3143 original MIT fixture\nVC c 0 ${sign * 2}\nVB b 0 ${sign * 0.8}\nQ1 ${nodes} QM 2 M=3\n.model QM ${polarity} TNOM=27 IS=1e-14 BF=100 BR=4 IKF=0.001 IKR=0.002 ${coeff}\n.options temp=${temperature} reltol=1e-10 abstol=1e-15 vntol=1e-12\n${analysis === 'op' ? '.op' : `.dc VB ${sign * 0.7} ${sign * 0.8} ${sign * 0.02}`}\n.end\n`;
          const name = `${polarity}-${mode}-${temperature}-${label}-${analysis}`;
          const input = join(scratch, 'deck.cir');
          const raw = join(scratch, 'out.raw');
          writeFileSync(input, deck);
          const native = () => {
            execFileSync('ngspice', ['-n', '-b', '-r', raw, input], { env: { ...process.env, SPICE_ASCIIRAWFILE: '1' }, stdio: 'pipe', timeout: 30000 });
            const plot = parseNgspiceRaw(readFileSync(raw, 'utf8')).find(p => p.grid.length === (analysis === 'op' ? 1 : 6));
            assert.ok(plot, name);
            return Object.fromEntries(Object.entries(plot.signals).filter(([s]) => /^i\(/.test(s))
              .map(([s, points]) => [s, points.map(point => point.re)]));
          };
          const values = native();
          const repeated = native();
          const result = await simulate(deck);
          for (const [signal, expected] of Object.entries(values)) {
            const node = signal.slice(2, -1);
            const actual = result.dcSweep ? Array.from(result.dcSweep.current(node)) : [result.dc!.current(node)];
            assert.equal(actual.length, expected.length, `${name} ${signal}`);
            const errors = expected.map((value, i) => Math.abs(actual[i] - value));
            repeatWorst = Math.max(repeatWorst, ...expected.map((v, i) => Math.abs(v - repeated[signal][i])));
            const max = Math.max(...errors);
            const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
            const ratio = Math.max(...errors.map((e, i) => e / Math.max(1e-12, Math.abs(expected[i]) * 1e-6)));
            losses.push({ name, signal, max, rms, ratio });
          }
          records.push({ name, deck, values });
        }
    writeFileSync(new URL('./oracle.json', import.meta.url), JSON.stringify(records) + '\n');
    const worst = Math.max(...losses.map(x => x.ratio));
    console.log(JSON.stringify({ decks: records.length, signals: losses.length, repeatWorst, worst, failed: losses.filter(x => x.ratio > 1), losses }));
    assert.ok(worst <= 1);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
