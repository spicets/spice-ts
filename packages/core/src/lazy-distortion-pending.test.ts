import { expect, it, vi } from 'vitest';
import { Diode } from './devices/diode.js';
import { parseAsync } from './parser/index.js';
import { simulate } from './simulate.js';

it.each([false, true])('snapshots distortion directive values before deferred loading (control=%s)', async control => {
  const circuit = await parseAsync(`pending distortion
V1 in 0 DC 0 DISTOF1 1
R1 in out 1k
D1 out 0 DM
.model DM D
.disto dec 2 1k 10k
${control ? '.control\nset filetype=ascii\nrun\nquit\n.endc' : ''}
.end`);
  if (control) expect(circuit.controlScript).toBeDefined();
  const directive = circuit.analyses.find(analysis => analysis.type === 'disto')!;
  if (directive.type !== 'disto') throw new Error('missing distortion directive');
  const pending = simulate(circuit);
  directive.stopFreq = 1000;
  const result = await pending;
  if (control) expect(result.control).toBeDefined();
  const distortion = control ? result.control?.runs[0].result.distortion : result.distortion;
  expect(distortion?.frequencies).toEqual([1000, 3162.2776601683795, 10000]);
});

it('resets distortion mode after solver failure and allows retry', async () => {
  const circuit = await parseAsync(`failure cleanup
V1 in 0 DC 0 DISTOF1 1
R1 in out 1k
D1 out 0 DM
.model DM D
.disto dec 2 1k 10k
.end`);
  const mode = vi.spyOn(Diode.prototype, 'setDistortionMode');
  const coefficients = vi.spyOn(Diode.prototype, 'distortionCoefficients').mockImplementationOnce(() => { throw new Error('injected distortion failure'); });
  try {
    await expect(simulate(circuit)).rejects.toThrow('injected distortion failure');
    expect(mode.mock.calls.map(([enabled]) => enabled)).toEqual([true, false]);
    const result = await simulate(circuit);
    expect(result.distortion?.frequencies).toEqual([1000, 3162.2776601683795, 10000]);
    expect(mode.mock.calls.map(([enabled]) => enabled)).toEqual([true, false, true, false]);
  } finally {
    mode.mockRestore();
    coefficients.mockRestore();
  }
});

it('snapshots control deck analyses before deferred solver loading', async () => {
  const circuit = await parseAsync(`pending control
V1 in 0 DC 0 DISTOF1 1
R1 in out 1k
D1 out 0 DM
.model DM D
.disto dec 2 1k 10k
.control
set filetype=ascii
run
quit
.endc
.end`);
  const pending = simulate(circuit);
  circuit.analyses.splice(0, circuit.analyses.length);
  const result = await pending;
  expect(result.control?.runs).toHaveLength(1);
  expect(result.control?.runs[0].result.distortion).toBeDefined();
});
