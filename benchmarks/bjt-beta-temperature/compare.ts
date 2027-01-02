// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

const cases = {
  baseline: '', zero: 'TBF1=0 TBF2=0 TBR1=0 TBR2=0', tbf1: 'TBF1=0.005', tbf2: 'TBF2=0.00005',
  tbr1: 'TBR1=0.005', tbr2: 'TBR2=0.00005',
  combined: 'TBF1=0.005 TBF2=0.00005 TBR1=0.005 TBR2=0.00005',
};

async function main(): Promise<void> {
  assert.match(execFileSync('ngspice', ['--version'], { encoding: 'utf8' }), /ngspice-47\b/);
  const scratch = mkdtempSync(join(tmpdir(), 'bjt-beta-3135-'));
  const records = [];
  const reports = [];
  try {
    for (const polarity of ['NPN', 'PNP']) for (const mode of ['forward', 'reverse'])
      for (const [label, coeff] of Object.entries(cases)) for (const temperature of [0, 27, 80])
        for (const source of ['circuit', 'temp', 'dtemp', 'multi']) for (const analysis of ['op', 'dc']) {
          const sign = polarity === 'NPN' ? 1 : -1;
          const instance = source === 'temp' ? `TEMP=${temperature}` : source === 'dtemp' || source === 'multi' ? `DTEMP=${temperature - 27}` : '';
          const circuitTemp = source === 'circuit' ? temperature : 27;
          const transistor = mode === 'forward' ? 'c b 0' : '0 b c';
          const second = source === 'multi' ? `VC2 c2 0 ${sign * 2}\nVB2 b2 0 ${sign * 0.68}\nQ2 ${mode === 'forward' ? 'c2 b2 0' : '0 b2 c2'} QM TEMP=0\n` : '';
          const deck = `BJT beta temperature original MIT fixture\nVC c 0 ${sign * 2}\nVB b 0 ${sign * 0.68}\nQ1 ${transistor} QM ${instance}\n${second}.model QM ${polarity} TNOM=27 IS=1e-14 BF=100 BR=4 XTB=1.5 ${coeff}\n.options temp=${circuitTemp} reltol=1e-10 abstol=1e-15 vntol=1e-12\n${analysis === 'op' ? '.op' : `.dc VB ${sign * 0.5} ${sign * 0.7} ${sign * 0.02}`}\n.end\n`;
          const name = `${polarity.toLowerCase()}-${mode}-${label}-${temperature}-${source}-${analysis}`;
          const input = join(scratch, 'deck.cir');
          const raw = join(scratch, 'out.raw');
          writeFileSync(input, deck);
          execFileSync('ngspice', ['-n', '-b', '-r', raw, input], { env: { ...process.env, SPICE_ASCIIRAWFILE: '1' }, stdio: 'pipe', timeout: 30000 });
          const plot = parseNgspiceRaw(readFileSync(raw, 'utf8')).find(p => p.grid.length === (analysis === 'op' ? 1 : 11));
          assert.ok(plot, name);
          const values = Object.fromEntries(Object.entries(plot.signals).filter(([s]) => /^(v|i)\(/.test(s))
            .map(([s, points]) => [s, points.map(point => point.re)]));
          records.push({ name, deck, values });
          const result = await simulate(deck);
          for (const [signal, expected] of Object.entries(values)) {
            const node = signal.slice(2, -1);
            const current = signal.startsWith('i(');
            const actual = result.dcSweep ? Array.from(current ? result.dcSweep.current(node) : result.dcSweep.voltage(node))
              : [current ? result.dc!.current(node) : result.dc!.voltage(node)];
            assert.equal(actual.length, expected.length, `${name} ${signal}`);
            const peak = Math.max(current ? 1e-10 : 1e-4, ...expected.map(Math.abs));
            const errors = expected.map((value, i) => Math.abs(actual[i] - value) / peak);
            const max = Math.max(...errors);
            const rms = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length);
            reports.push({ name, signal, max, rms });
          }
        }
    writeFileSync(new URL('oracle.json', import.meta.url), JSON.stringify(records) + '\n');
    writeFileSync(new URL('losses.json', import.meta.url), JSON.stringify(reports, null, 2) + '\n');
    const worst = Math.max(...reports.map(report => report.max));
    console.log(JSON.stringify({ decks: records.length, signals: reports.length, worst, losses: reports.filter(report => report.max > 0.01).length }));
    assert.ok(worst <= 0.01);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
