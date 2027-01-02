import { describe, expect, it } from 'vitest';
import { parse } from '../parser/index.js';
import { resolveVdmosModel } from './vdmos-model.js';

const deck = `VDMOS finite inputs
Vd d 0 2
Vg g 0 3
M1 d g 0 power
.model power VDMOSN (VTO=1 KP=0.1)
.op
.end`;

const parameters = [
  'VTO', 'VTH0', 'KP', 'PHI', 'LAMBDA', 'THETA', 'RD', 'RS', 'RG', 'TNOM', 'KF', 'AF',
  'RQ', 'VQ', 'MTRIODE', 'TCVTH', 'VTOTC', 'MU', 'BEX', 'TEXP0', 'TEXP1', 'TRD1', 'TRD2',
  'TRG1', 'TRG2', 'TRS1', 'TRS2', 'TRB1', 'TRB2', 'SUBSHIFT', 'KSUBTHRES',
  'TKSUBTHRES1', 'TKSUBTHRES2', 'BV', 'IBV', 'NBV', 'RDS', 'RB', 'N', 'TT',
  'EG', 'XTI', 'IS', 'VJ', 'VP', 'CJO', 'M', 'FC', 'CGDMIN', 'CGDMAX', 'A',
  'CGS', 'RTHJC', 'RTHCA', 'CTHJ', 'VGS_MAX', 'VGD_MAX', 'VDS_MAX',
  'VGSR_MAX', 'VGDR_MAX', 'PD_MAX', 'ID_MAX', 'IDR_MAX', 'TE_MAX', 'RTH_EXT', 'DERATING',
];

describe('VDMOS model finite inputs (#3320)', () => {
  it.each(parameters.flatMap(name => [NaN, Infinity, -Infinity].map(value => [name, value] as const)))
  ('rejects %s=%s at the resolver and public compile boundary', (name, value) => {
    const model = { name: 'power', type: 'VDMOSN', params: { [name]: value } };
    const error = expect.objectContaining({ name: 'InvalidCircuitError', code: 'INVALID_CIRCUIT',
      message: expect.stringContaining(name) });
    expect(() => resolveVdmosModel(model)).toThrow(error);
    const circuit = parse(deck);
    circuit.addModel(model);
    expect(() => circuit.compile()).toThrow(error);
  });

  it.each([['VTO', 'VTH0'], ['TCVTH', 'VTOTC'], ['MU', 'BEX']])
  ('rejects invalid %s even if %s later overrides it', (first, second) => {
    expect(() => resolveVdmosModel({ name: 'power', type: 'VDMOSN', params: { [first]: NaN, [second]: 1 } }))
      .toThrow(expect.objectContaining({ code: 'INVALID_CIRCUIT', message: expect.stringContaining(first) }));
  });

  it.each(['VDMOSN', 'VDMOSP'])('preserves finite defaults, clamps, aliases and warnings for %s', type => {
    const { model, warnings } = resolveVdmosModel({ name: 'power', type, params: {
      VTO: 1, VTH0: 2, TCVTH: 0.1, VTOTC: 0.2, MU: -1, BEX: -2,
      EG: 0, FC: 1, IS: -1, UNKNOWN: NaN,
    } });
    expect(model.type).toBe(type === 'VDMOSP' ? -1 : 1);
    expect([model.vth0, model.tcvth, model.mu]).toEqual([2, 0.2, -2]);
    expect([model.diode.eg, model.diode.fc, model.diode.is]).toEqual([0.1, 0.95, 1e-28]);
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('unknown');
  });
});
