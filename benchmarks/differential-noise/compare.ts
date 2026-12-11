#!/usr/bin/env tsx
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { simulate } from '../../packages/core/src/index.js';
import { assertMatchedFrequencies, metrics, readNoiseRaw, required, type NoiseData } from '../noise-raw.js';

void main();

async function main(): Promise<void> {
  const fixturePath = resolve('benchmarks/differential-noise/differential-divider.cir');
  const fixture = readFileSync(fixturePath);
  const workspace = mkdtempSync(join(tmpdir(), 'spicets-differential-noise-'));
  try {
    const rawPath = join(workspace, 'ngspice.raw');
    const ngspiceVersionOutput = execFileSync('ngspice', ['--version'], { encoding: 'utf8' });
    const ngspiceVersion = ngspiceVersionOutput.match(/ngspice-(\d+)/)?.[0]
      ?? 'ngspice (version not parsed)';
    const ngspiceStart = performance.now();
    execFileSync('ngspice', ['-b', '-r', rawPath, fixturePath], {
      encoding: 'utf8', timeout: 30_000,
    });
    const ngspiceRuntimeMilliseconds = performance.now() - ngspiceStart;
    const reference = readNoiseRaw(rawPath);

    const spiceStart = performance.now();
    const result = await simulate(fixture.toString('utf8'));
    const spiceTsRuntimeMilliseconds = performance.now() - spiceStart;
    if (!result.noise) throw new Error('spice-ts returned no noise result');
    if (result.noise.outputNode !== 'outp' || result.noise.outputReferenceNode !== 'outn') {
      throw new Error('spice-ts returned the wrong differential output identity');
    }
    const actual: NoiseData = {
      frequencies: result.noise.frequencies,
      output: result.noise.outputNoiseDensity,
      input: result.noise.inputNoiseDensity,
      integratedOutput: required(result.noise.integratedOutputNoise, 'integrated output noise'),
      integratedInput: required(result.noise.integratedInputNoise, 'integrated input noise'),
    };
    assertMatchedFrequencies(actual.frequencies, reference.frequencies);
    const unsupported = await verifyUnsupportedForms();
    const diode = await compareDiode(workspace);
    const semiconductors = await compareSemiconductors(workspace);

    const report = JSON.stringify({
      fixture: 'benchmarks/differential-noise/differential-divider.cir',
      sha256: createHash('sha256').update(fixture).digest('hex'),
      source: {
        url: 'https://github.com/mfiumara/spice-ts/issues/255',
        revision: 'issue-255 project-authored reference fixture as of 2026-10-10',
        licence: 'MIT',
      },
      identicalNetlistForBothEngines: true,
      commands: {
        ngspice: 'ngspice -b -r <temporary-raw-path> benchmarks/differential-noise/differential-divider.cir',
        spiceTs: 'pnpm bench:differential-noise',
      },
      versions: {
        reference: ngspiceVersion,
        spiceTsBaseRevision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        spiceTsWorkingTreeDirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim().length > 0,
        node: process.version,
      },
      machine: {
        platform: platform(), release: release(), architecture: process.arch,
        cpu: cpus()[0]?.model ?? 'unknown',
      },
      convergence: { ngspice: 'success', spiceTs: 'success' },
      runtimeMilliseconds: {
        ngspiceProcess: ngspiceRuntimeMilliseconds,
        spiceTsInProcess: spiceTsRuntimeMilliseconds,
        caveat: 'Different process boundaries; reported honestly, not a speed claim.',
      },
      matchedPointCount: reference.frequencies.length,
      errors: {
        outputDensity: metrics(actual.output, reference.output),
        inputDensity: metrics(actual.input, reference.input),
        integratedOutput: metrics([actual.integratedOutput], [reference.integratedOutput]),
        integratedInput: metrics([actual.integratedInput], [reference.integratedInput]),
      },
      unsupported,
      diode,
      semiconductors,
      exclusions: [
        'Current-valued noise outputs remain unsupported; current-source input referral is covered by benchmarks/current-source-noise (#314).',
        'JFET series resistance and BSIM3 noise, and other unsupported device noise forms, remain explicitly unsupported.',
        'Stepped noise remains unsupported; resistor noise follows circuit temperature.',
      ],
      losses: [
        'Every non-zero residual is retained in errors; no tolerance or circuit value is tuned per engine.',
        'Semiconductor coverage is limited to already-supported noise source models.',
        'Runtime values are not directly comparable because ngspice includes process startup.',
      ],
      redReceipt: 'Remediation RED: focused noise test 1 failed, 47 passed; the reviewer NJF deck unexpectedly returned 7 points and outputNoiseDensity[0]=5.028812192176008e-9.',
      potetoModeReceipt: 'benchmarks/differential-noise/POTETO.md records the traced flow, considered designs, chosen explicit noisy-semiconductor guard, TDD sequence, benchmark checkpoint, and scope bounds.',
    }, null, 2);

    const outputIndex = process.argv.indexOf('--output');
    if (outputIndex >= 0) {
      const outputPath = process.argv[outputIndex + 1];
      if (!outputPath) throw new Error('--output requires a path');
      writeFileSync(resolve(outputPath), `${report}\n`);
    }
    console.log(report);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

async function compareDiode(workspace: string): Promise<object> {
  // This is the exact original MIT deck documented in diode-differential-noise.md.
  const deck = `* MIT original differential diode noise #2212
V1 in 0 DC 1 AC 1
R1 in outp 1k
R2 outn 0 1k
D1 outp outn DMOD
.model DMOD D(IS=1e-14 N=1 KF=1e-10 AF=1)
.noise v(outp,outn) V1 dec 3 100 10k
.end
`;
  return compareDeck(workspace, 'diode', deck);
}

async function compareSemiconductors(workspace: string): Promise<Record<string, object>> {
  // Original MIT decks; BJT and MOS1 also appear in noise-semiconductor-differential.test.ts.
  const decks: Record<string, string> = {
    BJT: `* MIT original BJT differential noise
VCC vcc 0 5
VIN in 0 DC 0.8 AC 1
VBIAS bias 0 0.8
R1 vcc outp 2k
R2 vcc outn 2k
RE emit 0 1k
Q1 outp in emit QMOD
Q2 outn bias emit QMOD
.model QMOD NPN (IS=1e-14 BF=100)
.noise v(outp,outn) VIN dec 3 100 10k
.end
`,
    MOS1: `* MIT original MOS1 differential noise
VDD vdd 0 5
VIN in 0 DC 2 AC 1
R1 vdd outp 2k
R2 outn 0 1k
M1 outp in outn outn MMOD W=10u L=1u
.model MMOD NMOS (LEVEL=1 VTO=0.7 KP=200u LAMBDA=0.02)
.noise v(outp,outn) VIN dec 3 100 10k
.end
`,
    JFET: `* MIT original JFET differential noise
V1 in 0 DC 1 AC 1
R1 in outp 1k
R2 outn 0 1k
J1 outp in outn JMOD
.model JMOD NJF (LEVEL=1 BETA=2.69e-5 VTO=-3.795 LAMBDA=0.0181 AF=1 KF=0.05)
.noise v(outp,outn) V1 dec 3 100 10k
.end
`,
  };
  const results: Record<string, object> = {};
  for (const [name, deck] of Object.entries(decks)) results[name] = await compareDeck(workspace, name, deck);
  return results;
}

async function compareDeck(workspace: string, name: string, deck: string): Promise<object> {
  const path = join(workspace, `${name}.cir`);
  const raw = join(workspace, `${name}.raw`);
  writeFileSync(path, deck);
  execFileSync('ngspice', ['-b', '-r', raw, path], { encoding: 'utf8', timeout: 30_000 });
  const reference = readNoiseRaw(raw);
  const result = await simulate(deck);
  if (!result.noise) throw new Error(`spice-ts returned no ${name} noise result`);
  assertMatchedFrequencies(result.noise.frequencies, reference.frequencies);
  const normalizedMetrics = (actual: number[], expected: number[]): object => ({
    ...metrics(actual, expected),
    normalizedMaximumError: Math.max(...actual.map((value, index) => Math.abs(value - expected[index])))
      / Math.max(1e-12, ...expected.map(Math.abs)),
  });
  return {
    sha256: createHash('sha256').update(deck).digest('hex'),
    identicalNetlistForBothEngines: true,
    matchedPointCount: reference.frequencies.length,
    errors: {
      outputDensity: normalizedMetrics(result.noise.outputNoiseDensity, reference.output),
      inputDensity: normalizedMetrics(result.noise.inputNoiseDensity, reference.input),
      integratedOutput: normalizedMetrics([required(result.noise.integratedOutputNoise, 'integrated output noise')], [reference.integratedOutput]),
      integratedInput: normalizedMetrics([required(result.noise.integratedInputNoise, 'integrated input noise')], [reference.integratedInput]),
    },
  };
}

async function verifyUnsupportedForms(): Promise<Array<{ form: string; status: string; error: string }>> {
  const cases = [
    {
      form: 'current output',
      deck: 'V1 in 0 AC 1\nR1 in 0 1k\n.noise i(V1) V1 dec 3 100 10k',
      expected: /Unsupported \.noise form/,
    },
    {
      form: 'stepped noise',
      deck: 'V1 in 0 AC 1\nR1 in 0 1k\n.noise v(in) V1 dec 3 100 10k\n.step param R1 list 1k 2k',
      expected: /\.step cannot be combined with \.noise/,
    },
    {
      form: 'differential JFET series-resistance noise',
      deck: 'V1 in 0 DC 1 AC 1\nR1 in outp 1k\nR2 outn 0 1k\nJ1 outp in outn JMOD\n.model JMOD NJF (LEVEL=1 BETA=2.69e-5 VTO=-3.795 LAMBDA=0.0181 AF=1 KF=0.05 RD=10)\n.noise v(outp,outn) V1 dec 3 100 10k',
      expected: /JFET.*noise|noise.*JFET/i,
    },
    {
      form: 'differential BSIM3 noise',
      deck: 'V1 in 0 DC 1 AC 1\nR1 in outp 1k\nR2 outn 0 1k\nM1 outp in outn outn MMOD\n.model MMOD NMOS (LEVEL=49 VTH0=1 U0=400 TOX=4n)\n.noise v(outp,outn) V1 dec 3 100 10k',
      expected: /MOSFET.*noise|noise.*MOSFET/i,
    },
  ];
  const results = [];
  for (const testCase of cases) {
    try {
      // The first SPICE line is the title; without one the first element card is dropped.
      await simulate(`* ${testCase.form}\n${testCase.deck}`);
    } catch (error) {
      const message = (error as Error).message;
      if (!testCase.expected.test(message)) throw error;
      results.push({ form: testCase.form, status: 'explicitly rejected', error: message });
      continue;
    }
    throw new Error(`${testCase.form} unexpectedly succeeded`);
  }
  return results;
}
