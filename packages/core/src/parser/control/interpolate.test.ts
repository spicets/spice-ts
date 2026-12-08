import { describe, expect, it } from 'vitest';
import { simulate } from '../../simulate.js';

// Self-authored public-domain reference deck. ngspice-47: 0 5 10.
const deck = `Interpolation source plot reference
V1 1 0 1
R1 1 0 1k
.control
set numdgt=15
setplot new
let x = vector(3)
let x[0] = 0
let x[1] = 1
let x[2] = 2
setscale x
let y = vector(3)
let y[0] = 0
let y[1] = 10
let y[2] = 20
setplot new
let t = vector(3)
let t[0] = 0
let t[1] = 0.5
let t[2] = 1
setscale t
let z = interpolate(unknown1.y)
echo $&z
quit
.endc
.end
`;

describe('interpolate source plot scale (#2559)', () => {
  it('uses the source plot scale for a constructed vector', async () => {
    const result = await simulate(deck);
    expect(result.control!.output).toEqual(['0 5 10']);
  });
});
