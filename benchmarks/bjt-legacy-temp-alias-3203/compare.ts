// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

async function main(): Promise<void> {
  assert.match(execFileSync('ngspice', ['--version'], { encoding: 'utf8' }), /ngspice-47\b/);
  const dir = mkdtempSync(join(tmpdir(), 'bjt-alias-3203-'));
  const fixtures: { name: string; deck: string; values: Record<string, number[]> }[] = [];
  let count = 0, max = 0, sum = 0, losses = 0, failures = 0;
  try {
    for (const type of ['NPN', 'PNP']) for (const temp of [0, 27, 85]) {
      for (const analysis of ['op', 'dc']) for (const [label, coeff, extra, tnom] of [
        ['legacy', 'TRB=.003 TRC=-.002 TRE=.001', '', 'TNOM=25'],
        ['numbered', 'TRB1=.003 TRC1=-.002 TRE1=.001', '', 'TNOM=25'],
        ['mixed', 'TRB=.001 TRB1=.002 TRB=.003 TRC1=.004 TRC=-.002 TRE=.002 TRE1=.001', '', 'TNOM=25'],
        ['numbered-last', 'TRB=.001 TRB1=.003 TRC=-.001 TRC1=-.002 TRE=.002 TRE1=.001', '', 'TNOM=25'],
        ['matching-rbm', 'TRB=.003 TRM1=.003 TRC=-.002 TRE=.001', '', 'TNOM=25'],
        ['zero', 'TRB=0 TRC=0 TRE=0', '', 'TNOM=25'],
        ['default', '', '', 'TNOM=25'],
        ['instance-temp', 'TRB=.003 TRC=-.002 TRE=.001', 'TEMP=45 DTEMP=10', 'TNOM=25'],
        ['instance-dtemp', 'TRB=.003 TRC=-.002 TRE=.001', 'DTEMP=10', 'TNOM=25'],
        ['tnom-order', 'TRB=.003 TRC=-.002 TRE=.001', '', 'TNOM=15 TREF=25'],
      ]) {
        const name = `${type}-${temp}-${analysis}-${label}`;
        const sign = type === 'PNP' ? '-' : '';
        const deck = `BJT legacy aliases #3203, original MIT fixture
VC vc 0 ${sign}5
VB vb 0 ${sign}0.8
RLOAD vc c 100
RBIAS vb b 1k
Q1 c b 0 QM ${extra}
.model QM ${type} (${tnom} IS=1e-14 BF=150 VAF=60 IKF=0.01 RB=500 RC=30 RE=10 ${coeff})
.options temp=${temp} reltol=1e-8 abstol=1e-14 vntol=1e-10
${analysis === 'op' ? '.op' : `.dc VB ${sign}0.7 ${sign}0.8 ${sign}0.05`}
.end
`;
        const input = join(dir, 'deck.cir'), raw = join(dir, 'out.raw');
        writeFileSync(input, deck);
        rmSync(raw, { force: true });
        execFileSync('ngspice', ['-n', '-b', '-r', raw, input], { encoding: 'utf8', env: { ...process.env, SPICE_ASCIIRAWFILE: '1' }, timeout: 30000 });
        const plot = parseNgspiceRaw(readFileSync(raw, 'utf8'))[0];
        assert.ok(plot);
        const values = Object.fromEntries(['v(c)', 'v(b)', 'i(vc)', 'i(vb)'].map(signal => {
          assert.ok(plot.signals[signal], `${name} missing ${signal}`);
          return [signal, plot.signals[signal].map(value => value.re)];
        }));
        fixtures.push({ name, deck, values });
        if (process.argv.includes('--update')) continue;
        let result: Awaited<ReturnType<typeof simulate>>;
        try { result = await simulate(deck); }
        catch (error) {
          failures++;
          console.error(JSON.stringify({ name, failure: String(error) }));
          continue;
        }
        for (const [signal, expected] of Object.entries(values)) {
          const current = signal.startsWith('i('), node = signal.slice(2, -1);
          const actual = result.dcSweep ? Array.from(current ? result.dcSweep.current(node) : result.dcSweep.voltage(node)) : [current ? result.dc!.current(node) : result.dc!.voltage(node)];
          assert.equal(actual.length, expected.length, `${name} ${signal}`);
          expected.forEach((reference, index) => {
            const error = Math.abs(actual[index] - reference);
            count++; max = Math.max(max, error); sum += error * error;
            if (!Number.isFinite(error) || error > 1e-8 + 1e-5 * Math.abs(reference)) {
              losses++; console.error(JSON.stringify({ name, signal, index, reference, actual: actual[index], error }));
            }
          });
        }
      }
    }
    if (process.argv.includes('--update')) writeFileSync(new URL('../../packages/core/src/devices/fixtures/bjt-legacy-temp-alias-3203.json', import.meta.url), JSON.stringify(fixtures) + '\n');
    else {
      console.log(JSON.stringify({ fixtures: fixtures.length, samples: count, maxAbsoluteError: max, rmsAbsoluteError: Math.sqrt(sum / count), losses, failures }));
      assert.equal(losses + failures, 0);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
