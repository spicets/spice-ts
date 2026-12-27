import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseNgspiceRaw } from './comparison-harness.js';

const dir = 'packages/core/src/devices/fixtures/bjt-quasisat-tran-3128';
const tmp = mkdtempSync(join(tmpdir(), 'bjt3128-'));
try {
  writeFileSync(join(tmp, '.spiceinit'), 'set filetype=ascii\n');
  const version = spawnSync('ngspice', ['--version'], { encoding: 'utf8' });
  if (version.status !== 0 || !version.stdout.includes('ngspice-47')) throw new Error('ngspice-47 required');
  const data = [];
  for (const name of ['npn-active', 'npn-saturated', 'pnp-active', 'pnp-saturated']) {
    const raw = join(tmp, `${name}.raw`);
    const run = spawnSync('ngspice', ['-b', '-r', raw, `${dir}/${name}.cir`], {
      env: { ...process.env, HOME: tmp }, encoding: 'utf8',
    });
    if (run.status !== 0) throw new Error(`${name}: ${run.stderr} ${run.stdout}`);
    const plot = parseNgspiceRaw(readFileSync(raw, 'utf8')).find(p => /transient/i.test(p.plotName));
    if (!plot) throw new Error(`no transient: ${name}`);
    console.info(name, plot.grid.length);
    data.push({
      name, time: plot.grid,
      signals: Object.fromEntries(Object.entries(plot.signals).map(([key, values]) => [key, values.map(v => v.re)])),
    });
  }
  writeFileSync(`${dir}/oracle.json`, JSON.stringify(data));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
