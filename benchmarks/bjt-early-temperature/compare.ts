// SPDX-License-Identifier: MIT
// Original decks, MIT. ngspice-47: https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
// https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c#L83-L97
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { simulate } from '../../packages/core/src/simulate.js';
import { parseNgspiceRaw } from '../comparison-harness.js';

const coefficients: Record<string, string> = {
  absent: '', zero: 'TVAF1=0 TVAF2=0 TVAR1=0 TVAR2=0',
  tvaf1: 'TVAF1=0.005', tvaf2: 'TVAF2=0.00005',
  tvar1: 'TVAR1=0.005', tvar2: 'TVAR2=0.00005',
  combined: 'TVAF1=0.005 TVAF2=0.00005 TVAR1=0.005 TVAR2=0.00005',
  negative: 'TVAF1=-0.03 TVAR1=-0.03',
};

async function main(): Promise<void> {
  assert.match(execFileSync('ngspice', ['--version'], { encoding: 'utf8' }), /ngspice-47\b/);
  const scratch = mkdtempSync(join(tmpdir(), 'bjt-3150-'));
  const records = [];
  const losses = [];
  const unsupported: string[] = [];
  const baseline = process.argv.includes('--baseline');
  let repeatWorst = 0;
  try {
    for (const polarity of ['NPN', 'PNP']) for (const mode of ['forward', 'reverse'])
      for (const temperature of [-20, 27, 100]) for (const [label, coeff] of Object.entries(coefficients))
        for (const analysis of ['op', 'dc'])
          for (const early of label === 'combined' && temperature === 100 ? ['normal', 'zero', 'omitted'] : ['normal']) {
          const sign = polarity === 'NPN' ? 1 : -1;
          const nodes = mode === 'forward' ? 'c b 0' : '0 b c';
          const voltages = early === 'normal' ? 'VAF=5 VAR=5' : early === 'zero' ? 'VAF=0 VAR=0' : '';
          const deck = `BJT Early voltage temperature original MIT fixture\nVC c 0 ${sign * 2}\nVB b 0 ${sign * 0.7}\nQ1 ${nodes} QM 2 M=3 DTEMP=10\n.model QM ${polarity} TNOM=27 IS=1e-14 BF=100 BR=4 ${voltages} ${coeff}\n.options temp=${temperature - 10} reltol=1e-10 abstol=1e-15 vntol=1e-12\n${analysis === 'op' ? '.op' : `.dc VC ${sign * 1} ${sign * 2} ${sign * 0.2}`}\n.end\n`;
          const name = `${polarity}-${mode}-${temperature}-${label}-${analysis}-${early}`;
          const input = join(scratch, 'deck.cir');
          const raw = join(scratch, 'out.raw');
          writeFileSync(input, deck);
          const native = () => {
            execFileSync('ngspice', ['-n', '-b', '-r', raw, input], { env: { ...process.env, SPICE_ASCIIRAWFILE: '1' }, stdio: 'pipe', timeout: 30000 });
            const plot = parseNgspiceRaw(readFileSync(raw, 'utf8')).find(p => p.grid.length === (analysis === 'op' ? 1 : 6));
            assert.ok(plot, name);
            return Object.fromEntries(Object.entries(plot.signals).filter(([s]) => /^(i|v)\((vc|vb|c|b)\)$/.test(s))
              .map(([s, points]) => [s, points.map(point => point.re)]));
          };
          const values = native();
          const repeated = native();
          for (const [signal, expected] of Object.entries(values)) {
            repeatWorst = Math.max(repeatWorst, ...expected.map((v, i) => Math.abs(v - repeated[signal][i])));
          }
          let result;
          try {
            result = await simulate(deck);
          } catch (error) {
            if (!baseline || !(error instanceof Error) || !('code' in error) || error.code !== 'UNSUPPORTED_TEMPERATURE') throw error;
            unsupported.push(name);
            continue;
          }
          assert.equal(Object.keys(values).length, 4, name);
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
            losses.push({ name, signal, max, rms });
          }
          records.push({ name, deck, values });
        }
    assert.equal(repeatWorst, 0, 'native repeatability');
    if (!baseline) writeFileSync(new URL('./oracle.json', import.meta.url), JSON.stringify(records) + '\n');
    console.log(JSON.stringify({ decks: records.length, signals: losses.length, unsupported, repeatWorst, worstMax: Math.max(...losses.map(x => x.max)), worstRms: Math.max(...losses.map(x => x.rms)), failed: losses.filter(x => x.max > 0.01 || x.rms > 0.01), losses }));
    assert.ok(losses.every(x => x.max <= 0.01 && x.rms <= 0.01));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
