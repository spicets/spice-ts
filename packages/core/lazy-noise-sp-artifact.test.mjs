import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { m2Netlist } from '../../benchmarks/performance/scaling-m2-fixture.mjs';

const root = resolve('packages/core');

test('built ESM import and RC1000 parse defer noise and S-parameter runtimes', () => {
  const generated = m2Netlist('rc-ladder-tran', 1000);
  const deck = generated.netlist.replace(/\.end\s*$/, `.save v(${generated.probe})\n.end\n`);
  assert.equal(createHash('sha256').update(deck).digest('hex'), 'fba1bc892ddc98276eb21c68ecca41582c07ddf05dcd56ccbebcbc22294d786b');
  const dir = mkdtempSync(resolve(tmpdir(), 'lazy-noise-sp-'));
  try {
    const log = resolve(dir, 'loaded');
    const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
    const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
    const script = `import { register } from 'node:module'; register(${JSON.stringify(hook)});
      const { parse } = await import(${JSON.stringify(entry)}); parse(${JSON.stringify(deck)});`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    const sources = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath)
      .filter(path => path.startsWith(`${root}/dist/`)).flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
    for (const solver of ['noise', 's-parameter']) {
      assert.ok(!sources.some(source => source.endsWith(`/analysis/${solver}.ts`)), `${solver} runtime loaded eagerly`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const noise = `noise test\nV1 in 0 ac 1\nR1 in out 1k\nR2 out 0 1k\n.noise v(out) V1 lin 3 1k 3k\n.end`;
const sp = n => `sp test\nV1 in 0 ac 1 portnum 1 z0 50\nR1 in out 100\nV2 out 0 portnum 2 z0 50\n.sp lin 3 1e6 3e6 ${n}\n.end`;
const cases = [
  [noise, 'noise', '12ad95b6e714e043cefc11128c2ce24f4f319bc9f81262595f92fbd6a1217d10'],
  [sp(0), 'sParameters', '00835ed1c9b4bc679154d0d3f5b139d7f4ffabfe18f27b11217990890bd74023'],
  [sp(1), 'sParameters', '9dc0e2752619030d6800c1387de94e3059d6fddc8f778b674c0bf14e145196e4'],
];
const digest = value => createHash('sha256').update(JSON.stringify(value, (_key, v) => v instanceof Map ? [...v] : v)).digest('hex');
// Baseline exports must remain present, but independent main-branch additions are allowed.
const baselineExports = `ACResult CCCS CCVS Circuit ControlScriptError ControlScriptExitError ConvergenceError CycleError DCResult DCSweepResult DEVICE_MODEL_TYPES DistortionResult InvalidCircuitError ModelTypeMismatchError NoiseResult ParseError PoleZeroResult SParameterResult SUPPORTED_MODEL_TYPES SensitivityResult SingularMatrixError SpiceError TimestepTooSmallError TopologyPreflightError TransferFunctionResult TransientResult UnsupportedCircuitModelTypeError UnsupportedCodeModelError UnsupportedControlCommandError UnsupportedMeasureError UnsupportedModelFlagError UnsupportedModelLevelError UnsupportedModelParameterError UnsupportedModelTypeError UnsupportedModelVersionError UnsupportedMultiplicityError UnsupportedResistorParameterError UnsupportedSourceWaveformError UnsupportedTemperatureError VCCS VCVS WasmNgspiceSimulator circuitFromDocument createSimulator createTransientSim estimateProtocolResultPointsV1 evaluateMeasureCards executeProtocolV1 frequencyGrid frequencyPointCount mapProtocolErrorV1 measureCard measurePlot ngspiceFourier operatingPointReport operatingPointReportProtocolV1 parse parseAsync parseTitleless parseTitlelessAsync preflightTopology preprocess protocolCapabilitiesV1 simulate simulateNoiseProtocolV1 simulatePoleZeroProtocolV1 simulateProtocolV1 simulateStepStream simulateStream validateProtocolV1`.split(' ');

for (const [deck, solver] of [[noise, 'noise'], [sp(0), 's-parameter']]) {
  test(`built ESM loads ${solver} on execution`, () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'lazy-noise-sp-execute-'));
    try {
      const log = resolve(dir, 'loaded');
      const hook = pathToFileURL(resolve('benchmarks/performance/issue-1204/import-footprint-hook.mjs')).href;
      const entry = pathToFileURL(resolve(root, 'dist/index.js')).href;
      const script = `import { register } from 'node:module'; register(${JSON.stringify(hook)});
        const { simulate } = await import(${JSON.stringify(entry)}); await simulate(${JSON.stringify(deck)});`;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf8', env: { ...process.env, SPICE_FOOTPRINT_LOG: log, NODE_OPTIONS: '' },
      });
      assert.equal(child.status, 0, child.stderr);
      const sources = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(fileURLToPath)
        .filter(path => path.startsWith(`${root}/dist/`)).flatMap(path => JSON.parse(readFileSync(`${path}.map`, 'utf8')).sources);
      assert.ok(sources.some(source => source.endsWith(`/analysis/${solver}.ts`)));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('built ESM and CJS preserve same-base exports, results, errors and repeated-call isolation', async () => {
  const esm = await import(pathToFileURL(resolve(root, 'dist/index.js')).href);
  const cjs = createRequire(import.meta.url)(resolve(root, 'dist/index.cjs'));
  assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
  for (const engine of [esm, cjs]) {
    assert.deepEqual(baselineExports.filter(name => !(name in engine)), []);
    for (const [deck, key, expected] of cases) {
      for (let i = 0; i < 2; i++) assert.equal(digest((await engine.simulate(deck))[key]), expected);
    }
    await assert.rejects(engine.simulate('one port\nV1 a 0 ac 1 portnum 1\nR1 a 0 50\n.sp lin 2 1 2\n.end'), {
      name: 'InvalidCircuitError', message: '.sp needs at least two RF ports (V sources with portnum); found 1',
    });
  }
});

test('built ESM control host executes dynamic noise and SP analyses', async () => {
  const { simulate } = await import(pathToFileURL(resolve(root, 'dist/index.js')).href);
  const deck = `control\nV1 in 0 ac 1 portnum 1 z0 50\nR1 in out 100\nV2 out 0 portnum 2 z0 50\n.control\nnoise v(out) V1 lin 3 1k 3k\nsp lin 3 1e6 3e6 1\n.endc\n.end`;
  const result = await simulate(deck);
  assert.equal(result.control.runs.length, 2);
  assert.ok(result.control.runs[0].result.noise);
  assert.ok(result.control.runs[1].result.sParameters);
});
