import type { SimulationRequestV1, SpiceApiErrorV1 } from '@spice-ts/core/protocol';
import { nativeNumericParameterIsMapped } from '@spice-ts/core';

const invalid = (message: string): never => { throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} } satisfies SpiceApiErrorV1; };
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
export const numericPathKey = (path: string): string => {
  const [name, ...rest] = path.split('/');
  return [name.toLowerCase(), ...rest].join('/');
};

/** Canonicalize the field written by legacy component/source selectors. */
export function legacyTargetKey(name: string, selector: string): string {
  if (!/^[A-Za-z_][\w.:-]*$/.test(name)) return invalid(`Invalid legacy target name: ${name}`);
  const fields: Record<string, string> = {
    value: ({ r: 'resistance', c: 'capacitance', l: 'inductance', v: 'dc', i: 'dc' } as Record<string, string>)[name[0].toLowerCase()],
    component: ({ r: 'resistance', c: 'capacitance', l: 'inductance' } as Record<string, string>)[name[0].toLowerCase()],
    source: 'dc', acMagnitude: 'magnitude', 'ac-source': 'magnitude', sinAmplitude: 'amplitude', sffmAmplitude: 'amplitude', 'sin-source': 'amplitude', 'sffm-source': 'amplitude',
    sinFrequency: 'frequency', 'sin-frequency': 'frequency', sinDelay: 'delay', 'sin-delay': 'delay', sinDamping: 'damping', 'sin-damping': 'damping', 'sin-phase': 'phase',
    pulseHigh: 'v2', expHigh: 'v2', pulseWidth: 'width', 'pulse-width': 'width', pulsePeriod: 'period', 'pulse-period': 'period',
    sffmSignalFrequency: 'signalFrequency', 'sffm-signal-frequency': 'signalFrequency', sffmCarrierFrequency: 'carrierFrequency', 'sffm-carrier-frequency': 'carrierFrequency',
    'sffm-modulation-index': 'modulationIndex', 'sffm-delay': 'delay', 'pwl-delay': 'delay', amCarrierAmplitude: 'carrierAmplitude', 'am-source': 'carrierAmplitude',
    amModulationAmplitude: 'modulationAmplitude', 'am-modulation': 'modulationAmplitude', 'am-delay': 'delay', 'am-carrier-frequency': 'carrierFrequency', 'am-modulation-frequency': 'modulationFrequency',
    'am-carrier-phase': 'carrierPhase', 'am-modulation-phase': 'modulationPhase', 'exp-tau1': 'tau1', 'exp-tau2': 'tau2',
  };
  return fields[selector] ? numericPathKey(`${name}/params/${fields[selector]}`) : name.toLowerCase();
}

/** A path is ELEMENT/params/FIELD[/INDEX/FIELD...]. Only own parameter data is traversed. */
export function numericPath(request: SimulationRequestV1, path: string, value?: number): { nominal: number; request: SimulationRequestV1 } {
  const parts = path.split('/');
  if (parts.length < 3 || parts.length > 8 || !/^[A-Za-z_][\w.:-]*$/.test(parts[0]) || forbidden.has(parts[0]) || parts[1] !== 'params' ||
      parts.slice(2).some(p => !/^(?:[A-Za-z_]\w*|0|[1-9]\d*)$/.test(p) || forbidden.has(p))) invalid(`Unsafe numeric parameter path: ${path}`);
  if (request.input.format !== 'spice-ts') return invalid('Numeric paths require native spice-ts JSON input');
  const sourceSweep = request.input.document?.sourceSweep;
  if (typeof sourceSweep?.source === 'string' && sourceSweep.source.toLowerCase() === parts[0].toLowerCase() && parts.length === 3 && parts[2] === 'dc') {
    return invalid(`Numeric parameter path conflicts with source sweep: ${path}`);
  }
  const components = request.input.document?.circuit?.components;
  if (!Array.isArray(components) || components.some(c => c === null || typeof c !== 'object' || Array.isArray(c))) return invalid('Expected native circuit components');
  const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === parts[0].toLowerCase());
  if (matches.length !== 1) return invalid(`Unknown or ambiguous element in numeric path: ${path}`);
  let current: unknown = matches[0].params;
  for (const key of parts.slice(2)) {
    if (current === null || typeof current !== 'object' || (!Array.isArray(current) && Object.getPrototypeOf(current) !== Object.prototype && Object.getPrototypeOf(current) !== null) || !Object.hasOwn(current, key) ||
        (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(key))) return invalid(`Missing numeric parameter field in path: ${path}`);
    current = (current as Record<string, unknown>)[key];
  }
  if (typeof current !== 'number' || !Number.isFinite(current)) return invalid(`Path must reference an existing finite numeric parameter: ${path}`);
  let mapped = false;
  try { mapped = nativeNumericParameterIsMapped(matches[0], parts.slice(2)); } catch { /* malformed native component */ }
  if (!mapped) return invalid(`Unsupported native numeric parameter path: ${path}`);
  if (value === undefined) return { nominal: current, request };
  if (!Number.isFinite(value)) return invalid(`Non-finite value for numeric path: ${path}`);
  const input = request.input;
  const clone = structuredClone(matches[0].params);
  let parent: unknown = clone;
  const keys = parts.slice(2);
  for (const key of keys.slice(0, -1)) parent = (parent as Record<string, unknown>)[key];
  (parent as Record<string, unknown>)[keys[keys.length - 1]] = value;
  return { nominal: current, request: { ...request, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
    components: components.map(c => c === matches[0] ? { ...c, params: clone } : c),
  } } } } };
}
