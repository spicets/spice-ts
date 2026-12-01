import { describe, expect, it } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { simulateProtocolV1 } from '@spice-ts/core';
import type { SimulationRequestV1 } from '@spice-ts/core/protocol';
import { createToolExecutor, DEFAULT_MCP_LIMITS, executeTool, MCP_TOOLS } from './server.js';
import { runCorners } from './corners.js';

const source = '* Original MIT RC corner fixture\n.param rval=1k\nV1 in 0 DC 0 AC 1\nR1 in out {rval}\nC1 out 0 1u\n.ac dec 200 1 100k\n.end';
const request = { apiVersion: '1', input: { format: 'spice', source } };
const measurement = { kind: 'cross', signal: 'db(v(out))', analysis: 0, value: -10 * Math.log10(2), edge: 'falling' };
const corners = [{ name: 'slow', params: { rval: 1200 } }, { name: 'fast', params: { rval: 800 } }, { name: 'hot', temp: 125 }];

// Original MIT divider, represented identically in all three protocol formats.
const components = [
  { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { waveform: 'dc', dc: 1 } },
  { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
  { type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 3000 } },
];
const analyses = [{ type: 'op' }];
const document = { format: 'spice-ts', schemaVersion: '1.0', circuit: { components, nets: ['in', 'out'] }, analyses, models: [], subcircuits: [] };
const circuit = [
  ...['in', 'out', '0'].map(name => ({ type: 'source_net', source_net_id: name, name })),
  ...components.flatMap((component, i) => [
    { type: 'source_component', source_component_id: component.id, name: component.name,
      ...[{ ftype: 'simple_voltage_source', voltage: 1 }, { ftype: 'simple_resistor', resistance: 1000 }, { ftype: 'simple_resistor', resistance: 3000 }][i] },
    ...component.ports.flatMap((port, j) => [
      { type: 'source_port', source_port_id: `${component.id}-${j}`, source_component_id: component.id, name: port.name },
      { type: 'source_trace', source_trace_id: `${component.id}-${j}`, connected_source_port_ids: [`${component.id}-${j}`], connected_source_net_ids: [port.net] },
    ]),
  ]),
];
const protocolInputs = [
  { format: 'spice', source: '* Original MIT divider\nV1 in 0 1\nR1 in out 1k\nR2 out 0 3k\n.op\n.end' },
  { format: 'spice-ts', document },
  { format: 'circuit-json', circuit, analyses },
];
const dividerArgs = { corners: [{ name: 'nominal' }, { name: 'repeat' }], measurement: { kind: 'max', signal: 'v(out)', analysis: 0 } };

describe('native pulse timing corners', () => {
  it.each(['V', 'I'])('matches explicitly changed %s transient vectors and preserves input', async type => {
    const pulse = { waveform: 'pulse', v1: 0, v2: type === 'V' ? 1 : 0.001, delay: 0.001, rise: 0.0001, fall: 0.0001, width: 0.001, period: 0.004 };
    const part = (kind: string, name: string, p: string, n: string, params: Record<string, unknown>) => ({ type: kind, name, id: name, ports: [{ name: 'p', net: p }, { name: 'n', net: n }], params });
    const native = { apiVersion: '1', input: { format: 'spice-ts', document: { format: 'spice-ts', schemaVersion: '1.0', models: [], subcircuits: [], circuit: { nets: ['in', 'out'], components: [
      part(type, 'Drive', type === 'V' ? 'in' : '0', type === 'V' ? '0' : 'out', pulse),
      ...(type === 'V' ? [part('R', 'R1', 'in', 'out', { resistance: 1000 })] : []),
      part('R', 'R2', 'out', '0', { resistance: 1000 }), part('C', 'C1', 'out', '0', { capacitance: 1e-7 }),
    ] }, analyses: [{ type: 'tran', timestep: 0.00002, stopTime: 0.008 }] } } } as SimulationRequestV1;
    const variants = [
      { v1: 0, v2: pulse.v2 },
      { v1: 0, v2: pulse.v2, delay: 0.002, width: 0.002 },
      { v1: 0, v2: pulse.v2 * 2, delay: 0.0005, rise: 0.0002, fall: 0.0003, width: 0.002, period: 0.005 },
    ];
    const args = { request: native, measurement: { kind: 'at', signal: 'v(out)', analysis: 0, at: 0.0015 }, corners: variants.map((v, i) => ({ name: `c${i}`, pulseSources: { drive: v } })) };
    const before = structuredClone(args);
    const schema = MCP_TOOLS.find(t => t.name === 'spice_corners')!.inputSchema;
    const validate = new AjvJsonSchemaValidator().getValidator(schema);
    expect(validate(args).valid).toBe(true);
    const toolResult = await executeTool('spice_corners', args);
    expect(toolResult.isError, JSON.stringify(toolResult)).not.toBe(true);
    const seen: SimulationRequestV1[] = [];
    const result = await runCorners(args, native, 'spice-ts', async (changed, measurements) => {
      seen.push(changed);
      return executeTool('spice_measure', { request: changed, measurements });
    }, () => {});
    expect(result.corners.map(c => c.status)).toEqual(['complete', 'complete', 'complete']);
    expect(toolResult.structuredContent).toEqual(result);
    expect(args).toEqual(before);
    let maxError = 0;
    const transitions: number[] = [];
    for (const [i, variant] of variants.entries()) {
      const explicit = structuredClone(native);
      if (explicit.input.format !== 'spice-ts') throw new Error('native required');
      explicit.input.document.circuit.components[0].params = { ...pulse, ...variant };
      const a = (await simulateProtocolV1(seen[i])).analyses[0];
      const b = (await simulateProtocolV1(explicit)).analyses[0];
      if (a.type !== 'tran' || b.type !== 'tran') throw new Error('transient required');
      const crossing = a.voltagesV.out.findIndex(v => v >= 0.2);
      expect(crossing).toBeGreaterThan(0);
      transitions.push(a.timeS[crossing]);
      for (const [x, y] of [[a.timeS, b.timeS], ...Object.keys(b.voltagesV).map(k => [a.voltagesV[k], b.voltagesV[k]]), ...Object.keys(b.currentsA).map(k => [a.currentsA[k], b.currentsA[k]])]) {
        expect(x.length).toBe(y.length);
        x.forEach((v, j) => { const error = Math.abs(v - y[j]); maxError = Math.max(maxError, error); expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(y[j])); });
      }
      if (type === 'V' && i === 1) {
        const text = await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: '* timing clock\nVDrive in 0 PULSE(0 1 0.002 0.0001 0.0001 0.002 0.004)\nR1 in out 1000\nR2 out 0 1000\nC1 out 0 1e-7\n.tran 0.00002 0.008\n.end' } });
        const t = text.analyses[0];
        if (t.type !== 'tran') throw new Error('transient required');
        expect(a.timeS.length).toBe(t.timeS.length);
        for (let j = 0; j < a.timeS.length; j++) {
          for (const [actual, expected] of [[a.timeS[j], t.timeS[j]], [a.voltagesV.out[j], t.voltagesV.out[j]]]) {
            const error = Math.abs(actual - expected);
            maxError = Math.max(maxError, error);
            expect(error).toBeLessThanOrEqual(1e-8 + 1e-5 * Math.abs(expected));
          }
        }
      }
    }
    const values = result.corners.map(c => c.status === 'complete' && 'value' in c ? c.value : NaN);
    expect(Math.abs(values[0] - values[1])).toBeGreaterThan(0.01);
    expect(transitions[1] - transitions[0]).toBeGreaterThan(0.0009);
    console.info(`timing ${type}: at 1.5ms ${values.join(', ')} transitions ${transitions.join(', ')} max vector error ${maxError}`);
    const bad: Record<string, unknown>[] = ['delay', 'rise', 'fall', 'width', 'period'].flatMap(field => [-1, NaN, Infinity, 'bad'].map(value => ({ ...variants[0], [field]: value })));
    bad.push({ ...variants[0], extra: 1 });
    for (const value of bad.filter(v => Object.values(v).every(x => typeof x !== 'number' || Number.isFinite(x)))) expect(validate({ ...args, corners: [{ name: 'bad', pulseSources: { drive: value } }] }).valid).toBe(false);
    const invalid = await executeTool('spice_corners', { ...args, corners: [...bad.map((value, i) => ({ name: `bad${i}`, pulseSources: { drive: value } })), args.corners[1]] });
    const entries = (invalid.structuredContent as { corners: { status: string; error?: { code: string; message: string } }[] }).corners;
    expect(entries.slice(0, bad.length).every(e => e.status === 'failed' && e.error?.code === 'INVALID_REQUEST' && !!e.error.message)).toBe(true);
    expect(entries.at(-1)?.status).toBe('complete');
  });
});

describe('spice_corners protocol-v1', () => {
  it('propagates a deadline reached while applying component overrides', async () => {
    const overrides = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`R${i}`, 2000]));
    const input: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice', source: '* deck\n' + Object.keys(overrides).map(name => `${name} n 0 1k`).join('\n') + '\n.end' } };
    const deadline = { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } };
    let checks = 0;
    let solved = false;
    await expect(runCorners({ corners: [{ name: 'large', components: overrides }], measurement }, input, 'spice', async () => {
      solved = true;
      return { content: [] };
    }, () => { if (++checks >= 3) throw deadline; })).rejects.toBe(deadline);
    expect(solved).toBe(false);
  });
  it('observes cancellation during a large set of component overrides before solving', async () => {
    const count = 2048;
    const deck = '* many components\n' + Array.from({ length: count }, (_, i) => `R${i} n 0 1k`).join('\n') + '\n.op\n.end';
    const overrides = Object.fromEntries(Array.from({ length: count }, (_, i) => [`R${i}`, 2000]));
    const controller = new AbortController();
    let simulated = false;
    // Abort on the second event-loop turn, after a batch has been applied.
    setImmediate(() => setImmediate(() => controller.abort()));
    const response = await executeTool('spice_corners', {
      request: { ...request, input: { format: 'spice', source: deck } },
      corners: [{ name: 'large', components: overrides }], measurement: dividerArgs.measurement,
    }, { signal: controller.signal, simulate: async () => { simulated = true; return { status: 'complete', analyses: [] }; } });
    expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 'CANCELLED' } } });
    expect(simulated).toBe(false);
  });
  it('runs native temperature corners against direct protocol and text references without mutation', async () => {
    // A diode makes this divider temperature-dependent. Native R currently ignores TC1.
    const thermalDocument: import('@spice-ts/core/protocol').SpiceTsCircuitDocumentV1 = { ...document, format: 'spice-ts', schemaVersion: '1.0', models: [{ name: 'DM', type: 'D', params: { IS: 1e-12 } }], circuit: { ...document.circuit, components: [
      { type: 'V', id: 'V1', name: 'V1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: '0' }], params: { dc: 1 } },
      { type: 'R', id: 'R1', name: 'R1', ports: [{ name: 'p', net: 'in' }, { name: 'n', net: 'out' }], params: { resistance: 1000 } },
      { type: 'R', id: 'R2', name: 'R2', ports: [{ name: 'p', net: 'out' }, { name: 'n', net: '0' }], params: { resistance: 3000 } },
      { type: 'D', id: 'D1', name: 'D1', ports: [{ name: 'anode', net: 'out' }, { name: 'cathode', net: '0' }], params: {}, model: 'DM' },
    ] }, analyses: [{ type: 'op' }] };
    const native: SimulationRequestV1 = { apiVersion: '1', input: { format: 'spice-ts', document: thermalDocument }, options: { temperature: 60, nominalTemperature: 27, reltol: 1e-8, limits: { maxResultPoints: 100 } } };
    const temperatures = [0, 27, 100];
    const args = { request: native, corners: [...temperatures.map(temp => ({ name: String(temp), temp })), { name: 'failed', params: {} }, { name: 'repeat', temp: 27 }, { name: 'inherited' }], measurement: dividerArgs.measurement };
    const before = JSON.stringify(args);
    const actual = await executeTool('spice_corners', args);
    expect(actual.isError, JSON.stringify(actual.structuredContent)).not.toBe(true);
    const values: number[] = [];
    for (const temp of temperatures) {
      const direct = await simulateProtocolV1({ ...native, options: { ...native.options, temperature: temp } });
      const text = await simulateProtocolV1({ apiVersion: '1', input: { format: 'spice', source: `* thermal divider\nV1 in 0 1\nR1 in out 1k\nR2 out 0 3k\nD1 out 0 DM\n.model DM D(IS=1e-12)\n.options TNOM=27 RELTOL=1e-8\n.temp ${temp}\n.op\n.end` } });
      const a = direct.analyses[0]; const b = text.analyses[0];
      if (a.type !== 'op' || b.type !== 'op') throw new Error('Expected OP');
      const value = a.voltagesV.out;
      expect(Math.abs(value / b.voltagesV.out - 1)).toBeLessThanOrEqual(1e-6);
      values.push(value);
    }
    const data = actual.structuredContent as { corners: { status: string; value: number }[]; summary: { min: { value: number }; max: { value: number }; spread: number } };
    for (const [i, value] of values.entries()) {
      expect(data.corners[i].status).toBe('complete');
      expect(Math.abs(data.corners[i].value / value - 1)).toBeLessThanOrEqual(1e-6);
    }
    expect(data.corners[3]).toMatchObject({ status: 'failed', error: { code: 'INVALID_REQUEST' } });
    expect(data.corners[4]).toMatchObject({ status: 'complete', value: values[1] });
    const inherited = await simulateProtocolV1(native);
    const inheritedOp = inherited.analyses[0];
    if (inheritedOp.type !== 'op') throw new Error('Expected OP');
    expect(data.corners[5]).toMatchObject({ status: 'complete', value: inheritedOp.voltagesV.out });
    expect(new Set(values).size).toBe(3);
    expect(data.summary.min.value).toBe(Math.min(...values));
    expect(data.summary.max.value).toBe(Math.max(...values));
    expect(data.summary.spread).toBe(Math.max(...values) - Math.min(...values));
    expect(JSON.stringify(args)).toBe(before);
  });
  it('advertises accepted formats and SPICE-only overrides', async () => {
    expect(await executeTool('spice_capabilities', {})).toMatchObject({ structuredContent: {
      inputFormats: ['spice', 'spice-ts', 'circuit-json'], tools: expect.arrayContaining(['spice_corners']),
    } });
    expect(MCP_TOOLS.find(tool => tool.name === 'spice_corners')!.description).toContain('circuit-json temperature and JSON parameter overrides');
  });

  it('preserves native validation, cancellation and resource limits', async () => {
    const request = { apiVersion: '1', input: protocolInputs[1], options: { limits: { maxResultPoints: 0 } } };
    const args = { request, measurement: dividerArgs.measurement, corners: [{ name: 'cold', temp: 0 }] };
    for (const temp of [NaN, Infinity, -273.15, -300, '27']) {
      expect(await executeTool('spice_corners', { ...args, corners: [{ name: 'bad', temp }] })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
    expect(await executeTool('spice_corners', { ...args, corners: Array.from({ length: 65 }, (_, i) => ({ name: String(i), temp: 27 })) })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxCorners' } } } });
    expect(await executeTool('spice_corners', args, { signal: AbortSignal.abort() })).toMatchObject({ isError: true, structuredContent: { error: { code: 'CANCELLED' } } });
    expect(await executeTool('spice_corners', args)).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'RESOURCE_LIMIT' } }], summary: null } });
  });

  it.each(protocolInputs)('returns identical divider results for $format without mutation', async input => {
    const args = { ...dividerArgs, request: { apiVersion: '1', input, options: { reltol: 1e-8 } } };
    const before = JSON.stringify(args);
    const tool = MCP_TOOLS.find(tool => tool.name === 'spice_corners')!;
    expect(new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid).toBe(true);
    const baseline = await executeTool('spice_corners', { ...args, request: { ...args.request, input: protocolInputs[0] } });
    expect(baseline.isError).not.toBe(true);
    const response = await executeTool('spice_corners', args);
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    expect(response.structuredContent).toEqual(baseline.structuredContent);
    expect(response).toMatchObject({ structuredContent: { corners: [{ value: 0.75 }, { value: 0.75 }], summary: { spread: 0 } } });
    expect(JSON.stringify(args)).toBe(before);
  });

  it.each(protocolInputs.slice(1))('isolates unsupported overrides for $format', async input => {
    const response = await executeTool('spice_corners', {
      ...dividerArgs, request: { apiVersion: '1', input },
      corners: [{ name: 'params', params: {} }, { name: 'temp', temp: 125 }, { name: 'nominal' }],
    });
    expect(response).toMatchObject({ structuredContent: { corners: [
      { name: 'params', status: 'failed', error: { code: 'INVALID_REQUEST' } },
      input.format === 'spice-ts' ? { name: 'temp', status: 'complete', value: 0.75 } : { name: 'temp', status: 'failed', error: { code: 'INVALID_REQUEST' } },
      { name: 'nominal', status: 'complete', value: 0.75 },
    ] } });
  });

  it('isolates component overrides for circuit-json input', async () => {
    const response = await executeTool('spice_corners', {
      ...dividerArgs, request: { apiVersion: '1', input: protocolInputs[2] },
      corners: [{ name: 'unsupported', components: { R2: 2000 } }, { name: 'nominal' }],
    });
    expect(response).toMatchObject({ structuredContent: { corners: [
      { status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'complete', value: 0.75 },
    ] } });
  });

  it.each([
    { format: 'spice-ts', document: '{broken' },
    { format: 'spice-ts', document: {} },
    { format: 'circuit-json', circuit: {}, analyses },
  ])('returns a stable structured error for malformed $format input', async input => {
    await expect(executeTool('spice_corners', { ...dividerArgs, request: { apiVersion: '1', input } }))
      .resolves.toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
  });
});

describe('spice_corners', () => {
  it('returns RC cutoffs within 1e-3 relative error and named extrema without mutation', async () => {
    const before = JSON.stringify({ request, corners });
    const response = await executeTool('spice_corners', { request, corners, measurement });
    expect(response.isError, JSON.stringify(response.structuredContent)).not.toBe(true);
    const data = response.structuredContent as { corners: { name: string; status: string; value: number; unit: string }[]; summary: { min: { name: string; value: number }; max: { name: string; value: number }; spread: number; unit: string } };
    expect(data.corners.map(c => c.name)).toEqual(['slow', 'fast', 'hot']);
    for (const [i, resistance] of [1200, 800, 1000].entries()) {
      expect(data.corners[i]).toMatchObject({ status: 'complete', unit: 'Hz' });
      expect(Math.abs(data.corners[i].value * (2 * Math.PI * resistance * 1e-6) - 1)).toBeLessThan(1e-3);
    }
    expect(data.summary).toMatchObject({ min: { name: 'slow' }, max: { name: 'fast' }, unit: 'Hz' });
    expect(data.summary.spread).toBe(data.summary.max.value - data.summary.min.value);
    expect(JSON.stringify({ request, corners })).toBe(before);
  });

  it('isolates parameter, parse and measurement failures and handles all-failed results', async () => {
    const response = await executeTool('spice_corners', { request, measurement, corners: [corners[0], { name: 'bad', params: { missing: 1 } }, corners[1]] });
    expect(response).toMatchObject({ structuredContent: { corners: [{ status: 'complete' }, { name: 'bad', status: 'failed', error: { code: 'UNKNOWN_PARAMETER', phase: 'validation' } }, { status: 'complete' }], summary: { min: { name: 'slow' }, max: { name: 'fast' } } } });
    const conditional = source.replace('R1 in out {rval}', '.if rval < 0\n.invalid_corner\n.else\nR1 in out {rval}\n.endif');
    expect(await executeTool('spice_corners', { request: { ...request, input: { format: 'spice', source: conditional } }, measurement, corners: [{ name: 'bad', params: { rval: -1 } }, corners[0]] })).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: expect.any(String) } }, { status: 'complete' }] } });
    expect(await executeTool('spice_corners', { request, corners: [corners[0]], measurement: { ...measurement, signal: 'v(missing)' } })).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'UNKNOWN_SIGNAL' } }], summary: null } });
  });

  it('rejects excessive and malformed corners before solving', async () => {
    expect(await executeTool('spice_corners', { request, measurement, corners: Array.from({ length: 65 }, (_, i) => ({ name: String(i) })) })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxCorners', maximum: 64, actual: 65 } } } });
    for (const invalid of [[], [{ name: '' }], [{ name: 'a' }, { name: 'a' }], [{ name: 'a', temp: NaN }], [{ name: 'a', temp: -274 }], [{ name: 'a', unexpected: 1 }]]) {
      expect(await executeTool('spice_corners', { request, measurement, corners: invalid })).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_REQUEST' } } });
    }
  });

  it('applies temperature overrides to the actual circuit', async () => {
    const thermal = '* Thermal resistor\nV1 out 0 1\nR1 out 0 rm 1k\n.model rm R(TC1=0.01 TNOM=27)\n.temp 0\n.op\n.end';
    const result = await executeTool('spice_corners', { request: { ...request, input: { format: 'spice', source: thermal } }, corners: [{ name: 'nominal', temp: 27 }, { name: 'hot', temp: 127 }], measurement: { kind: 'at', signal: 'i(V1)', analysis: 0, at: 0 } });
    expect(result).toMatchObject({ structuredContent: { corners: [{ value: expect.closeTo(-0.001, 8) }, { value: expect.closeTo(-0.0005, 8) }] } });
  });

  it('reuses DC and transient measurements and resolves ties to the first named corner', async () => {
    for (const analysis of ['.dc V1 0 1 0.5', '.tran 1u 2u']) {
      const deck = '* Divider\n.param rval=1k\nV1 in 0 1\nR1 in out {rval}\nR2 out 0 1k\n' + analysis + '\n.end';
      expect(await executeTool('spice_corners', { request: { ...request, input: { format: 'spice', source: deck } }, corners: [{ name: 'first', params: { rval: 1000 }, temp: 125 }, { name: 'second' }], measurement: { kind: 'max', signal: 'v(out)', analysis: 0 } })).toMatchObject({ structuredContent: { corners: [{ value: expect.closeTo(0.5, 8) }, { value: expect.closeTo(0.5, 8) }], summary: { min: { name: 'first' }, max: { name: 'first' }, spread: 0, unit: 'V' } } });
    }
  });

  it('isolates malformed parameter values and accepts the exact 64-corner boundary', async () => {
    expect(await executeTool('spice_corners', { request, measurement, corners: [{ name: 'bad', params: { rval: Infinity } }, corners[0]] })).toMatchObject({ structuredContent: { corners: [{ status: 'failed', error: { code: 'INVALID_REQUEST' } }, { status: 'complete' }] } });
    const execute = createToolExecutor({ streamLimits: { maxConcurrentJobs: 0 } });
    const response = await execute('spice_corners', { request, measurement, corners: Array.from({ length: 64 }, (_, i) => ({ name: String(i) })) });
    expect(response.isError).not.toBe(true);
    expect(response.structuredContent?.corners).toHaveLength(64);
  });

  it('shares wall time, response bytes, cancellation and concurrency quotas', async () => {
    const args = { request, corners, measurement };
    expect(await executeTool('spice_corners', args, { signal: AbortSignal.abort() })).toMatchObject({ isError: true, structuredContent: { error: { code: 'CANCELLED' } } });
    expect(await executeTool('spice_corners', args, { limits: { ...DEFAULT_MCP_LIMITS, maxSerializedResultBytes: 50 } })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT' } } });
    const execute = createToolExecutor({ streamLimits: { maxConcurrentJobs: 0 } });
    expect(await execute('spice_corners', args)).toMatchObject({ structuredContent: { corners: corners.map(() => ({ status: 'failed', error: { code: 'RESOURCE_LIMIT' } })), summary: null } });
    expect(await executeTool('spice_corners', args, { limits: { ...DEFAULT_MCP_LIMITS, maxWallTimeMs: 20 }, simulate: async () => { await new Promise(resolve => setTimeout(resolve, 40)); return { status: 'complete', analyses: [] }; } })).toMatchObject({ isError: true, structuredContent: { error: { code: 'RESOURCE_LIMIT', details: { limit: 'maxWallTimeMs' } } } });
  });
});
