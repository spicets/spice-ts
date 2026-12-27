import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from '../../../../packages/core/src/index.js';

const randomCall = /\b(?:agauss|gauss|aunif|unif|limit)\s*\(/i;
type Sample = { ngspice: number; spiceTs: number };
export type SampledParameters =
  | { status: 'verified'; values: Record<string, Sample>; maxRelDelta: number; equal: true }
  | { status: 'unsupported'; ngspiceError: string; spiceTsError: string };

export function sampleParameters(input: Buffer): SampledParameters | undefined {
  const text = input.toString();
  if (!randomCall.test(text)) return undefined;
  const lines = text.split(/\r?\n/).filter(line => !/^\s*\*/.test(line) && randomCall.test(line));
  const targets = lines.flatMap(line => {
    const name = /^\s*([^\s.]+)\s/.exec(line)?.[1]?.toLowerCase();
    const matches = [...line.matchAll(/\b([\w]+)\s*=\s*['"{]?\s*(?:agauss|gauss|aunif|unif|limit)\s*\(/gi)];
    const calls = [...line.matchAll(/\b(?:agauss|gauss|aunif|unif|limit)\s*\(/gi)];
    if (!name || matches.length === 0 || calls.length !== matches.length) throw new Error('random expression cannot be mapped to an instance parameter');
    const names = new Set(matches.map(match => match[1].toLowerCase()));
    for (const match of line.matchAll(/\b([\w]+)\s*=\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:[a-z]+)?(?=\s|$)/gi)) names.add(match[1].toLowerCase());
    return [...names].map(param => ({ name, param, key: `@${name}[${param}]` }));
  });
  if (!targets.length || new Set(targets.map(t => t.key)).size !== targets.length) throw new Error('missing or duplicate random expression targets');
  let spice: Record<string, number> | undefined;
  let spiceError: string | undefined;
  let compiled: ReturnType<ReturnType<typeof parse>['compile']> | undefined;
  try {
    compiled = parse(text).compile();
  } catch (error) { spiceError = String(error); }
  if (compiled) {
    spice = Object.fromEntries(targets.map(target => {
      const device = compiled!.devices.find(device => device.name.toLowerCase() === target.name);
      const params = device && 'params' in device ? device.params : undefined;
      if (!params || typeof params !== 'object') throw new Error(`missing device ${target.name}`);
      const value = (params as Record<string, unknown>)[target.param.toUpperCase()];
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`missing parameter ${target.key}`);
      return [target.key, value];
    }));
  }
  const dir = mkdtempSync(join(tmpdir(), 'corpus-r-samples-'));
  try {
    const deck = text.replace(/^\s*\.end\s*$/im, `.control\nset numdgt=17\nop\nprint ${targets.map(t => t.key).join(' ')}\nquit\n.endc\n.end`);
    if (deck === text) throw new Error('missing .end for scratch probe');
    const path = join(dir, 'probe.cir');
    writeFileSync(path, deck);
    const runs = [0, 1].map(() => spawnSync('ngspice', ['-b', path], { encoding: 'utf8' }));
    const read = (run: typeof runs[number]) => {
      if (run.error) throw run.error;
      const output = `${run.stdout}\n${run.stderr}`;
      const values: Record<string, number> = {};
      for (const target of targets) {
        const line = output.split(/\r?\n/).find(line => line.toLowerCase().startsWith(`${target.key} =`));
        if (line) values[target.key] = Number(line.slice(line.indexOf('=') + 1).trim());
      }
      if (run.status !== 0) {
        const outputLines = output.split(/\r?\n/);
        const error = outputLines.find(line => /undefined parameter|cannot compute/i.test(line)) ?? outputLines.find(line => /error/i.test(line));
        return { error: error ?? `ngspice exited ${run.status} or omitted parameter output` };
      }
      if (targets.some(t => !Number.isFinite(values[t.key]))) throw new Error('ngspice omitted sampled parameter output');
      return { values };
    };
    const first = read(runs[0]);
    const second = read(runs[1]);
    if (JSON.stringify(first) !== JSON.stringify(second)) throw new Error('ngspice sampled parameters are not repeatable');
    if (first.error && spiceError) return { status: 'unsupported', ngspiceError: first.error, spiceTsError: spiceError };
    if (first.error || spiceError || !first.values || !spice) throw new Error(`one engine failed sampled parameter evaluation: ${first.error ?? spiceError}`);
    const values = Object.fromEntries(targets.map(t => [t.key, { ngspice: first.values![t.key], spiceTs: spice![t.key] }]));
    const maxRelDelta = Math.max(...Object.values(values).map(v => Math.abs(v.ngspice - v.spiceTs) / Math.max(Math.abs(v.ngspice), Math.abs(v.spiceTs), Number.MIN_VALUE)));
    if (maxRelDelta !== 0) throw new Error(`sampled parameters diverge: ${maxRelDelta}`);
    return { status: 'verified', values, maxRelDelta, equal: true };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
