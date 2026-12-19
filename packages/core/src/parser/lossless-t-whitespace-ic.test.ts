import { describe, expect, it } from 'vitest';
import { simulate } from '../simulate.js';
import { parseTitleless } from './index.js';

describe('lossless transmission-line whitespace IC', () => {
  it.each([1, 2, 3, 4])('zero-fills %i whitespace values like equals IC', count => {
    const values = ['0.2', '0.003', '0.4', '0.005'].slice(0, count);
    const expected = [0.2, 0.003, 0.4, 0.005].map((value, index) => index < count ? value : 0);
    for (const ic of [`IC ${values.join(' ')}`, `IC=${values.join(',')}`]) {
      const line = parseTitleless(`T1 in 0 out 0 Z0=25 Z0 50 ${ic} TD=1n`).compile().devices[0];
      expect(line).toMatchObject({ initialConditions: expected, impedance: 50 });
    }
  });

  it.each(['IC', 'IC TD=1n', 'IC 1e999', 'IC bad', 'IC 1 2 3 4 5', 'IC 1 IC 2'])
    ('preserves structured parse errors for %s', ic => {
      expect(() => parseTitleless(`T1 in 0 out 0 Z0=50 TD=1n ${ic}`)).toThrowError(
        expect.objectContaining({ name: 'ParseError', line: 1, context: expect.stringContaining('T1') }),
      );
    });

  // MIT decks, identical ngspice-47 inputs: ngspice -b -r deck.raw deck.cir
  // Values are linearly interpolated from ASCII raw vectors at these times.
  it.each([
    [1, [0.325, 0.175], [0.5, 0]],
    [2, [0.325, 0.175], [0, 0.5]],
  ])('matches ngspice UIC for port %i excitation', async (port, initial, during) => {
    const deck = `Whitespace IC port ${port}
V1 source 0 PULSE(0 1 2n 100p 100p 20n 40n)
R1 source ${port === 1 ? 'in' : 'out'} 50
T1 in 0 out 0 Z0=50 TD=1n IC 0.2 0.003 0.4 0.005
R2 ${port === 1 ? 'out' : 'in'} 0 50
.tran 20p 5n 0 20p UIC
.end
`;
    const result = (await simulate(deck)).transient!;
    let maxError = 0;
    for (const [time, expected] of [[0.5e-9, initial], [1.5e-9, [0, 0]], [2.5e-9, during], [3.5e-9, [0.5, 0.5]], [4.5e-9, [0.5, 0.5]]] as const) {
      const upper = result.time.findIndex(value => value >= time);
      expect(upper).toBeGreaterThan(0);
      const lower = upper - 1;
      const fraction = (time - result.time[lower]) / (result.time[upper] - result.time[lower]);
      for (const [index, node] of ['in', 'out'].entries()) {
        const values = result.voltage(node);
        const value = values[lower] + fraction * (values[upper] - values[lower]);
        maxError = Math.max(maxError, Math.abs(value - expected[index]));
        expect(Math.abs(value - expected[index]), `${port} ${node} at ${time}: ${value}`)
          .toBeLessThanOrEqual(1e-10 + 1e-5 * Math.abs(expected[index]));
      }
    }
    console.info(`port ${port}: max absolute error ${maxError} V at 10 matched node/time samples`);
  });

  it('parses and simulates a whitespace IC vector', async () => {
    const deck = `Whitespace IC
V1 in 0 1
T1 in 0 out 0 Z0=50 TD=1n IC 0.2 0.003 0.4 0.005
R1 out 0 50
.op
.end`;
    expect(parseTitleless('T1 in 0 out 0 Z0=50 TD=1n IC 0.2 0.003 0.4 0.005').compile().devices[0])
      .toMatchObject({ initialConditions: [0.2, 0.003, 0.4, 0.005] });
    const result = await simulate(deck);
    expect(result.dc!.voltage('in')).toBeCloseTo(1, 10);
    expect(result.dc!.voltage('out')).toBeCloseTo(1, 10);
    expect(result.dc!.current('V1')).toBeCloseTo(-0.02, 10);
  });
});
