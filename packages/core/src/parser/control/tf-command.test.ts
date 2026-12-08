import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored MIT-licensed regression deck.
const divider = `* divider
Vin in 0 1
R1 in out 1k
R2 out 0 1k`;

const diode = `* self-authored biased diode amplifier
Vin in 0 0.6
R1 in out 1k
D1 out 0 dm
.model dm D (IS=1e-14 N=1)`;

describe('control tf', () => {
  it('executes a transfer function and retains its scalar vectors', async () => {
    const result = await simulate(`${divider}\n.control\ntf v(out) Vin\necho $curplot $&transfer_function $&input_impedance $&output_impedance\n.endc\n.end`);
    const dot = await simulate(`${divider}\n.tf v(out) Vin\n.end`);
    expect(result.transferFunction).toEqual(dot.transferFunction);
    expect(result.control!.runs.map(run => [run.plot, run.analysis])).toEqual([['tf1', 'tf']]);
    expect(result.control!.output).toEqual(['tf1 0.5 2000 500']);
  });

  it('matches the dot card and ngspice-47 for a biased diode', async () => {
    const result = await simulate(`${diode}\n.control\ntf v(out) Vin\necho $curplot\n.endc\n.end`);
    const dot = await simulate(`${diode}\n.tf v(out) Vin\n.end`);
    expect(result.transferFunction).toEqual(dot.transferFunction);
    const tf = result.transferFunction!;
    for (const [actual, reference] of [[tf.transfer, 0.4389187267939018], [tf.inputResistance, 1782.272992798098], [tf.outputResistance, 438.9187267939017]]) {
      expect(Math.abs((actual - reference) / reference)).toBeLessThan(1e-3);
    }
  });

  it.each([
    ['v(out,in)', 'Vin'],
    ['i(Vin)', 'vin'],
    ['v(out)', 'Iin'],
  ])('supports output %s and input %s through the same parser and solver', async (output, input) => {
    const deck = `${divider}\nIin 0 in 0`;
    const result = await simulate(`${deck}\n.control\nTf ${output} ${input}\necho $curplot\n.endc\n.end`);
    const dot = await simulate(`${deck}\n.tf ${output} ${input}\n.end`);
    expect(result.transferFunction).toEqual(dot.transferFunction);
    expect(result.control!.runs[0].plot).toBe('tf1');
  });

  it('retains previous tf plots across alter and reset', async () => {
    const result = await simulate(`${divider}
.control
tf v(out) vin
alter R2 3k
tf v(out) VIN
reset
tf v(out) Vin
let old = tf1.transfer_function
let middle = tf2.transfer_function
echo $curplot $&old $&middle $&transfer_function
.endc
.end`);
    expect(result.control!.output).toEqual(['tf3 0.5 0.75 0.5']);
    expect(result.control!.runs.map(run => run.result.transferFunction!.transfer)).toEqual([0.5, 0.75, 0.5]);
  });

  it('exposes tf vectors after run of a dot card', async () => {
    const result = await simulate(`${divider}\n.tf v(out) Vin\n.control\nrun\necho $curplot $&transfer_function\nquit\n.endc\n.end`);
    expect(result.control!.output).toEqual(['tf1 0.5']);
  });

  it.each(['tf v(missing) Vin', 'tf v(out) Vmissing'])(
    'attaches command text to unknown circuit input errors: %s', async command => {
      await expect(simulate(`${divider}\n.control\n${command}\n.endc\n.end`)).rejects.toMatchObject({ line: 6, context: command });
    },
  );

  it.each(['tf v(out)', 'tf v(out,,in) Vin', 'tf v(missing) Vin', 'tf v(out) Vmissing'])(
    'reports source context for malformed or unknown inputs: %s', async command => {
      await expect(simulate(`${divider}\n.control\n${command}\n.endc\n.end`)).rejects.toMatchObject({ line: 6 });
    },
  );
});
