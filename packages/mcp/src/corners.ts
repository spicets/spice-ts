import { mapProtocolErrorV1 } from '@spice-ts/core';
import type { SimulationRequestV1, SpiceApiErrorV1 } from '@spice-ts/core/protocol';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { measurementListSchema } from './measure.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { overrideParameters, ParameterOverrideError, paramsSchema } from './params.js';
import { overrideComponent } from './sweep.js';
import { legacyTargetKey, numericPath, numericPathKey } from './numeric-path.js';

export const MAX_CORNERS = 64;
type AcSourceOverride = { magnitude: number; phaseDegrees: number };
type PulseSourceOverride = { v1?: number; v2?: number; delay?: number; rise?: number; fall?: number; width?: number; period?: number };
type ExpSourceOverride = { v1: number; v2: number; td1?: number; tau1?: number; td2?: number; tau2?: number };
type SinSourceOverride = { offset: number; amplitude: number; frequency: number; delay?: number; damping?: number; phase?: number };
type SffmSourceOverride = { offset: number; amplitude: number; carrierFrequency?: number; signalFrequency?: number; modulationIndex?: number; delay?: number; signalPhase?: number; carrierPhase?: number };
type AmSourceOverride = { offset: number; carrierAmplitude: number; modulationAmplitude?: number; modulationFrequency?: number; carrierFrequency?: number; delay?: number; modulationPhase?: number; carrierPhase?: number };
type PwlSourceOverride = { points?: { time: number; value: number }[]; delay?: number };
type Corner = { name: string; paths?: Record<string, number>; params?: Record<string, number>; temp?: number; components?: Record<string, number>; sources?: Record<string, number>; acSources?: Record<string, AcSourceOverride>; pulseSources?: Record<string, PulseSourceOverride>; sinSources?: Record<string, SinSourceOverride>; expSources?: Record<string, ExpSourceOverride>; sffmSources?: Record<string, SffmSourceOverride>; amSources?: Record<string, AmSourceOverride>; pwlSources?: Record<string, PwlSourceOverride> };
type CornerResult = { name: string; status: 'complete'; value: number; unit: string }
  | { name: string; status: 'failed'; error: unknown };
type CornerSummary = { min: { name: string; value: number }; max: { name: string; value: number }; spread: number; unit: string };
type Limits = { min?: number; max?: number };
type NamedMeasurement = { id: string; measurement: unknown; limits?: Limits };
type NamedMeasurementResult = { id: string } & ({ value: number; unit: string; withinLimits?: boolean } | { error: unknown });
type MultiCornerResult = { name: string; status: 'complete'; measurements: NamedMeasurementResult[] } | { name: string; status: 'failed'; error: unknown };
export type CornersResult = { corners: CornerResult[]; summary: CornerSummary | null };
export type MultiCornersResult = { corners: MultiCornerResult[]; summaries: { id: string; summary: CornerSummary | null }[] };

const pointSchema = { type: 'object', required: ['name', 'value'], additionalProperties: false, properties: { name: { type: 'string' }, value: { type: 'number' } } };
const summarySchema = { anyOf: [{ type: 'null' }, { type: 'object', required: ['min', 'max', 'spread', 'unit'], additionalProperties: false, properties: { min: pointSchema, max: pointSchema, spread: { type: 'number' }, unit: { type: 'string' } } }] };
const cornerErrorSchema = { anyOf: [{ $ref: '#/$defs/apiError' }, { type: 'object', required: ['code', 'message'], additionalProperties: false, properties: { code: { type: 'string' }, message: { type: 'string' } } }] };
const failedCornerSchema = { type: 'object', required: ['name', 'status', 'error'], additionalProperties: false, properties: { name: { type: 'string' }, status: { const: 'failed' }, error: cornerErrorSchema } };
const namedResultSchema = { oneOf: [
  { type: 'object', required: ['id', 'value', 'unit'], additionalProperties: false, properties: { id: { type: 'string' }, value: { type: 'number' }, unit: { type: 'string' }, withinLimits: { type: 'boolean', description: 'Inclusive comparison against requested bounds, in the returned unit.' } } },
  { type: 'object', required: ['id', 'error'], additionalProperties: false, properties: { id: { type: 'string' }, error: cornerErrorSchema } },
] };
export const cornersOutputSchemas = [
  { type: 'object', required: ['corners', 'summary'], additionalProperties: false, properties: {
    corners: { type: 'array', items: { oneOf: [failedCornerSchema, { type: 'object', required: ['name', 'status', 'value', 'unit'], additionalProperties: false, properties: { name: { type: 'string' }, status: { const: 'complete' }, value: { type: 'number' }, unit: { type: 'string' } } }] } }, summary: summarySchema,
  } },
  { type: 'object', required: ['corners', 'summaries'], additionalProperties: false, properties: {
    corners: { type: 'array', items: { oneOf: [failedCornerSchema, { type: 'object', required: ['name', 'status', 'measurements'], additionalProperties: false, properties: { name: { type: 'string' }, status: { const: 'complete' }, measurements: { type: 'array', items: namedResultSchema } } }] } },
    summaries: { type: 'array', items: { type: 'object', required: ['id', 'summary'], additionalProperties: false, properties: { id: { type: 'string' }, summary: summarySchema } } },
  } },
];

const namedMeasurementsSchema = { type: 'array', minItems: 1, maxItems: 16, items: {
  type: 'object', required: ['id', 'measurement'], additionalProperties: false, properties: {
    id: { type: 'string', minLength: 1, maxLength: 128, pattern: '.*\\S.*' }, measurement: measurementListSchema.items,
    limits: { type: 'object', minProperties: 1, additionalProperties: false, description: 'Inclusive finite bounds in the returned measurement unit; min must not exceed max.', properties: { min: { type: 'number' }, max: { type: 'number' } } },
  },
} };
const validateNamedMeasurements = new AjvJsonSchemaValidator().getValidator(namedMeasurementsSchema);

export const cornersProperties = {
  corners: { type: 'array', minItems: 1, maxItems: MAX_CORNERS, items: {
    type: 'object', required: ['name'], additionalProperties: false, properties: {
      name: { type: 'string', minLength: 1, maxLength: 128 }, params: paramsSchema,
      paths: { type: 'object', description: 'Native numeric overrides keyed by ELEMENT/params/FIELD[/INDEX/FIELD]; element names are case-insensitive, fields exact.', additionalProperties: { type: 'number' } },
      components: { type: 'object', description: 'Case-insensitive top-level R/C/L component value overrides. Names must match ^[A-Za-z_][\\w.:-]*$; values must be finite and positive. Invalid names fail their corner.', additionalProperties: { type: 'number', exclusiveMinimum: 0 } },
      sources: { type: 'object', description: 'Case-insensitive top-level native spice-ts DC voltage or current source overrides. Values must be finite; invalid targets fail their corner.', additionalProperties: { type: 'number' } },
      pwlSources: { type: 'object', description: 'Case-insensitive top-level native V/I PWL point-list and delay overrides. Supply at least one; omitted fields and repeat are preserved. Times must be finite, nonnegative, and nondecreasing.', additionalProperties: { type: 'object', minProperties: 1, additionalProperties: false, properties: { delay: { type: 'number', minimum: 0 }, points: { type: 'array', minItems: 1, maxItems: 1024, items: { type: 'object', required: ['time', 'value'], additionalProperties: false, properties: { time: { type: 'number', minimum: 0 }, value: { type: 'number' } } } } } } },
      acSources: { type: 'object', description: 'Case-insensitive top-level native V/I AC excitation overrides; targets must use an AC or DC waveform. Invalid targets fail their corner.', additionalProperties: { type: 'object', required: ['magnitude', 'phaseDegrees'], additionalProperties: false, properties: { magnitude: { type: 'number', minimum: 0 }, phaseDegrees: { type: 'number' } } } },
      pulseSources: { type: 'object', description: 'Case-insensitive top-level native V/I pulse overrides. Supply at least one level or timing field; omitted fields are preserved. Invalid targets fail their corner.', additionalProperties: { type: 'object', minProperties: 1, additionalProperties: false, properties: { v1: { type: 'number' }, v2: { type: 'number' }, delay: { type: 'number', minimum: 0 }, rise: { type: 'number', minimum: 0 }, fall: { type: 'number', minimum: 0 }, width: { type: 'number', minimum: 0 }, period: { type: 'number', minimum: 0 } } } },
      expSources: { type: 'object', description: 'Case-insensitive top-level native V/I EXP level and optional timing overrides. Invalid targets fail their corner.', additionalProperties: { type: 'object', required: ['v1', 'v2'], additionalProperties: false, properties: { v1: { type: 'number' }, v2: { type: 'number' }, td1: { type: 'number', minimum: 0 }, tau1: { type: 'number', minimum: 0 }, td2: { type: 'number', minimum: 0 }, tau2: { type: 'number', minimum: 0 } } } },
      sffmSources: { type: 'object', description: 'Case-insensitive top-level native V/I SFFM level and optional modulation and timing overrides. Phases are in degrees. Invalid targets fail their corner.', additionalProperties: { type: 'object', required: ['offset', 'amplitude'], additionalProperties: false, properties: { offset: { type: 'number' }, amplitude: { type: 'number', minimum: 0 }, carrierFrequency: { type: 'number', exclusiveMinimum: 0 }, signalFrequency: { type: 'number', exclusiveMinimum: 0 }, modulationIndex: { type: 'number', minimum: 0 }, delay: { type: 'number', minimum: 0 }, signalPhase: { type: 'number' }, carrierPhase: { type: 'number' } } } },
      amSources: { type: 'object', description: 'Case-insensitive top-level native V/I AM level and optional modulation and timing overrides. Phases are in degrees. Invalid targets fail their corner.', additionalProperties: { type: 'object', required: ['offset', 'carrierAmplitude'], additionalProperties: false, properties: { offset: { type: 'number' }, carrierAmplitude: { type: 'number', minimum: 0 }, modulationAmplitude: { type: 'number', minimum: 0 }, modulationFrequency: { type: 'number', exclusiveMinimum: 0 }, carrierFrequency: { type: 'number', exclusiveMinimum: 0 }, delay: { type: 'number', minimum: 0 }, modulationPhase: { type: 'number' }, carrierPhase: { type: 'number' } } } },
      sinSources: { type: 'object', description: 'Case-insensitive top-level native V/I sinusoidal excitation overrides. Invalid targets fail their corner.', additionalProperties: { type: 'object', required: ['offset', 'amplitude', 'frequency'], additionalProperties: false, properties: { offset: { type: 'number' }, amplitude: { type: 'number', minimum: 0 }, frequency: { type: 'number', exclusiveMinimum: 0 }, delay: { type: 'number', minimum: 0 }, damping: { type: 'number', minimum: 0 }, phase: { type: 'number' } } } },
      temp: { type: 'number', exclusiveMinimum: -273.15, description: 'Circuit temperature in degrees Celsius. Overrides SPICE temperature cards or native request options.temperature.' },
    },
  } },
  measurement: measurementListSchema.items,
  measurements: namedMeasurementsSchema,
};

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
function invalid(message: string): never {
  throw { code: 'INVALID_REQUEST', message, phase: 'validation', retryable: false, details: {} } satisfies SpiceApiErrorV1;
}

/** Named deterministic runs share the server's quota and one outer deadline. */
export async function runCorners(
  args: unknown, request: SimulationRequestV1, originalFormat: SimulationRequestV1['input']['format'],
  execute: (request: SimulationRequestV1, measurements: unknown[]) => Promise<CallToolResult>,
  check: (result: CornersResult | MultiCornersResult) => void,
): Promise<CornersResult | MultiCornersResult> {
  if (!record(args) || Object.keys(args).some(k => !['request', 'corners', 'measurement', 'measurements'].includes(k))) invalid('Invalid corners fields');
  const multi = Object.hasOwn(args, 'measurements');
  if (multi === Object.hasOwn(args, 'measurement')) invalid('Expected exactly one of measurement or measurements');
  if (!multi && !record(args.measurement)) invalid('Expected one measurement');
  if (multi && !validateNamedMeasurements(args.measurements).valid) invalid('Invalid named measurements');
  const named = multi ? args.measurements as NamedMeasurement[] : [];
  if (named.some(({ limits }) => limits && (
    (limits.min !== undefined && !Number.isFinite(limits.min)) ||
    (limits.max !== undefined && !Number.isFinite(limits.max)) ||
    (limits.min !== undefined && limits.max !== undefined && limits.min > limits.max)
  ))) invalid('Invalid measurement limits');
  if (new Set(named.map(m => m.id)).size !== named.length) invalid('Duplicate measurement id');
  if (!Array.isArray(args.corners) || !args.corners.length) invalid('corners must be a nonempty list');
  if (args.corners.length > MAX_CORNERS) throw {
    code: 'RESOURCE_LIMIT', message: 'Corner count cap exceeded', phase: 'validation', retryable: false,
    details: { limit: 'maxCorners', maximum: MAX_CORNERS, actual: args.corners.length },
  } satisfies SpiceApiErrorV1;
  const names = new Set<string>();
  for (const c of args.corners) {
    if (!record(c) || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 128 || names.has(c.name)
      || Object.keys(c).some(k => !['name', 'paths', 'params', 'temp', 'components', 'sources', 'acSources', 'pulseSources', 'sinSources', 'expSources', 'sffmSources', 'amSources', 'pwlSources'].includes(k))
      || (c.temp !== undefined && (typeof c.temp !== 'number' || !Number.isFinite(c.temp) || c.temp <= -273.15))) invalid('Invalid or duplicate corner name or temperature');
    names.add(c.name);
  }
  if (request.input.format === 'spice' && typeof request.input.source !== 'string') invalid('Corners require SPICE text input');
  const result: CornersResult = { corners: [], summary: null };
  const multiResult: MultiCornersResult = { corners: [], summaries: named.map(({ id }) => ({ id, summary: null })) };
  const currentResult = () => multi ? multiResult : result;
  for (const corner of args.corners as Corner[]) {
    check(currentResult());
    let entry: CornerResult;
    let checkingLimits = false;
    try {
      let changed = overrideParameters(request, corner.params);
      if (corner.paths !== undefined) {
        if (!record(corner.paths)) invalid('paths must be an object');
        const keys = Object.keys(corner.paths).map(numericPathKey);
        if (new Set(keys).size !== keys.length) invalid('Duplicate numeric path');
        const targets = new Set<string>();
        if (record(corner.components)) for (const name of Object.keys(corner.components)) targets.add(legacyTargetKey(name, 'component'));
        if (record(corner.sources)) for (const name of Object.keys(corner.sources)) targets.add(legacyTargetKey(name, 'source'));
        for (const overrides of [corner.acSources, corner.pulseSources, corner.sinSources, corner.expSources, corner.sffmSources, corner.amSources, corner.pwlSources]) {
          if (!record(overrides)) continue;
          for (const [name, fields] of Object.entries(overrides)) {
            if (!record(fields)) continue;
            for (const field of Object.keys(fields)) targets.add(numericPathKey(`${name}/params/${overrides === corner.acSources && field === 'phaseDegrees' ? 'phase' : field}`));
          }
        }
        if (keys.some(key => [...targets].some(target => key === target || key.startsWith(`${target}/`)))) invalid('Overlapping numeric path and legacy corner override');
        for (const [path, value] of Object.entries(corner.paths)) {
          if (typeof value !== 'number' || !Number.isFinite(value)) invalid(`Invalid value for path ${path}`);
          changed = numericPath(changed, path, value).request;
        }
      }
      if (corner.pwlSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('PWL source overrides require native spice-ts JSON input');
        if (!record(corner.pwlSources)) invalid('pwlSources must be a record of point lists');
        const entries = Object.entries(corner.pwlSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) => {
          if (!/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['points', 'delay'].includes(k)) || (value.points === undefined && value.delay === undefined) || (value.delay !== undefined && (typeof value.delay !== 'number' || !Number.isFinite(value.delay) || value.delay < 0))) return true;
          if (value.points === undefined) return false;
          if (!Array.isArray(value.points) || value.points.length < 1 || value.points.length > 1024) return true;
          return value.points.some((point: unknown, i: number, all: unknown[]) => !record(point) || Object.keys(point).some(k => !['time', 'value'].includes(k)) || typeof point.time !== 'number' || !Number.isFinite(point.time) || point.time < 0 || typeof point.value !== 'number' || !Number.isFinite(point.value) || (i > 0 && point.time < (all[i - 1] as { time: number }).time));
        })) invalid('Invalid or duplicate PWL source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('PWL source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) || !record(target.params) || target.params.waveform !== 'pwl') invalid('Expected exactly one top-level PWL voltage or current source');
          const replacement = value as PwlSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...(replacement.points !== undefined ? { points: replacement.points.map(point => ({ ...point })) } : {}), ...(replacement.delay !== undefined ? { delay: replacement.delay } : {}) } } : c),
          } } } };
        }
      }
      if (corner.sources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('Source overrides require native spice-ts JSON input');
        if (!record(corner.sources)) invalid('sources must be a record of finite numbers');
        const entries = Object.entries(corner.sources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || typeof value !== 'number' || !Number.isFinite(value))) invalid('Invalid or duplicate source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('Source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || typeof target.params.dc !== 'number' || !Number.isFinite(target.params.dc) ||
            (target.params.waveform !== undefined && target.params.waveform !== 'dc') ||
            target.params.distortionF1 !== undefined || target.params.distortionF2 !== undefined) invalid('Expected exactly one top-level DC voltage or current source');
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, dc: value as number } } : c),
          } } } };
        }
      }
      if (corner.acSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('AC source overrides require native spice-ts JSON input');
        if (!record(corner.acSources)) invalid('acSources must be a record of AC excitations');
        const entries = Object.entries(corner.acSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['magnitude', 'phaseDegrees'].includes(k)) ||
          typeof value.magnitude !== 'number' || !Number.isFinite(value.magnitude) || value.magnitude < 0 ||
          typeof value.phaseDegrees !== 'number' || !Number.isFinite(value.phaseDegrees))) invalid('Invalid or duplicate AC source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('AC source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) || !record(target.params) ||
            (target.params.waveform !== undefined && !['dc', 'ac'].includes(target.params.waveform as string))) invalid('Expected exactly one top-level AC or DC voltage or current source');
          const excitation = value as AcSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, waveform: 'ac', magnitude: excitation.magnitude, phase: excitation.phaseDegrees } } : c),
          } } } };
        }
      }
      if (corner.pulseSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('Pulse source overrides require native spice-ts JSON input');
        if (!record(corner.pulseSources)) invalid('pulseSources must be a record of pulse levels');
        const entries = Object.entries(corner.pulseSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).length === 0 || Object.keys(value).some(k => !['v1', 'v2', 'delay', 'rise', 'fall', 'width', 'period'].includes(k)) ||
          (['v1', 'v2'] as const).some(k => Object.hasOwn(value, k) && (typeof value[k] !== 'number' || !Number.isFinite(value[k]))) ||
          (['delay', 'rise', 'fall', 'width', 'period'] as const).some(k => Object.hasOwn(value, k) && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (value[k] as number) < 0)))) invalid('Invalid or duplicate pulse source override: levels must be finite and timing values finite and nonnegative');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('Pulse source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || target.params.waveform !== 'pulse') invalid('Expected exactly one top-level pulse voltage or current source');
          const levels = value as PulseSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...levels } } : c),
          } } } };
        }
      }
      if (corner.expSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('EXP source overrides require native spice-ts JSON input');
        if (!record(corner.expSources)) invalid('expSources must be a record of EXP levels');
        const entries = Object.entries(corner.expSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['v1', 'v2', 'td1', 'tau1', 'td2', 'tau2'].includes(k)) ||
          typeof value.v1 !== 'number' || !Number.isFinite(value.v1) || typeof value.v2 !== 'number' || !Number.isFinite(value.v2) ||
          (['td1', 'tau1', 'td2', 'tau2'] as const).some(k => Object.hasOwn(value, k) && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (value[k] as number) < 0)))) invalid('Invalid or duplicate EXP source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('EXP source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || target.params.waveform !== 'exp') invalid('Expected exactly one top-level EXP voltage or current source');
          const levels = value as ExpSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...levels } } : c),
          } } } };
        }
      }
      if (corner.amSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('AM source overrides require native spice-ts JSON input');
        if (!record(corner.amSources)) invalid('amSources must be a record of AM excitations');
        const entries = Object.entries(corner.amSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['offset', 'carrierAmplitude', 'modulationAmplitude', 'modulationFrequency', 'carrierFrequency', 'delay', 'modulationPhase', 'carrierPhase'].includes(k)) ||
          typeof value.offset !== 'number' || !Number.isFinite(value.offset) ||
          typeof value.carrierAmplitude !== 'number' || !Number.isFinite(value.carrierAmplitude) || value.carrierAmplitude < 0 ||
          (['modulationAmplitude', 'modulationFrequency', 'carrierFrequency'] as const).some(k => k in value && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (k === 'modulationAmplitude' ? value[k] < 0 : value[k] <= 0))) ||
          (['delay', 'modulationPhase', 'carrierPhase'] as const).some(k => k in value && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (k === 'delay' && value[k] < 0))))) invalid('Invalid or duplicate AM source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('AM source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || target.params.waveform !== 'am') invalid('Expected exactly one top-level AM voltage or current source');
          const excitation = value as AmSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...excitation } } : c),
          } } } };
        }
      }
      if (corner.sffmSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('SFFM source overrides require native spice-ts JSON input');
        if (!record(corner.sffmSources)) invalid('sffmSources must be a record of SFFM excitations');
        const entries = Object.entries(corner.sffmSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['offset', 'amplitude', 'carrierFrequency', 'signalFrequency', 'modulationIndex', 'delay', 'signalPhase', 'carrierPhase'].includes(k)) ||
          typeof value.offset !== 'number' || !Number.isFinite(value.offset) ||
          typeof value.amplitude !== 'number' || !Number.isFinite(value.amplitude) || value.amplitude < 0 ||
          (['carrierFrequency', 'signalFrequency', 'modulationIndex'] as const).some(k => k in value && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (k === 'modulationIndex' ? value[k] < 0 : value[k] <= 0))) ||
          (['delay', 'signalPhase', 'carrierPhase'] as const).some(k => k in value && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (k === 'delay' && value[k] < 0))))) invalid('Invalid or duplicate SFFM source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('SFFM source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || target.params.waveform !== 'sffm') invalid('Expected exactly one top-level SFFM voltage or current source');
          const excitation = value as SffmSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...excitation } } : c),
          } } } };
        }
      }
      if (corner.sinSources !== undefined) {
        if (originalFormat !== 'spice-ts' || changed.input.format !== 'spice-ts') invalid('Sin source overrides require native spice-ts JSON input');
        if (!record(corner.sinSources)) invalid('sinSources must be a record of sinusoidal excitations');
        const entries = Object.entries(corner.sinSources);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || !record(value) || Object.keys(value).some(k => !['offset', 'amplitude', 'frequency', 'delay', 'damping', 'phase'].includes(k)) ||
          typeof value.offset !== 'number' || !Number.isFinite(value.offset) ||
          typeof value.amplitude !== 'number' || !Number.isFinite(value.amplitude) || value.amplitude < 0 ||
          typeof value.frequency !== 'number' || !Number.isFinite(value.frequency) || value.frequency <= 0 ||
          (['delay', 'damping', 'phase'] as const).some(k => k in value && (typeof value[k] !== 'number' || !Number.isFinite(value[k]) || (k !== 'phase' && (value[k] as number) < 0))))) invalid('Invalid or duplicate sin source override');
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          const input = changed.input;
          if (input.format !== 'spice-ts') invalid('Sin source overrides require native spice-ts JSON input');
          const components = input.document?.circuit?.components;
          if (!Array.isArray(components)) invalid('Expected native circuit components');
          const matches = components.filter(c => typeof c.name === 'string' && c.name.toLowerCase() === name.toLowerCase());
          const target = matches[0];
          if (matches.length !== 1 || typeof target.type !== 'string' || !['V', 'I'].includes(target.type.toUpperCase()) ||
            !record(target.params) || target.params.waveform !== 'sin') invalid('Expected exactly one top-level sin voltage or current source');
          const excitation = value as SinSourceOverride;
          changed = { ...changed, input: { ...input, document: { ...input.document, circuit: { ...input.document.circuit,
            components: components.map(c => c === target ? { ...c, params: { ...c.params, ...excitation } } : c),
          } } } };
        }
      }
      if (corner.components !== undefined) {
        if (originalFormat === 'circuit-json') invalid('Component overrides require SPICE text or native spice-ts JSON input');
        if (!record(corner.components)) invalid('components must be a record of positive finite numbers');
        const entries = Object.entries(corner.components);
        const keys = entries.map(([name]) => name.toLowerCase());
        if (new Set(keys).size !== keys.length || entries.some(([name, value]) =>
          !/^[A-Za-z_][\w.:-]*$/.test(name) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
          invalid('Invalid or duplicate component override');
        }
        for (const [index, [name, value]] of entries.entries()) {
          if (index % 8 === 0) {
            // Allow abort timers and other requests to run between bounded batches.
            await new Promise<void>(resolve => setImmediate(resolve));
            checkingLimits = true;
            check(currentResult());
            checkingLimits = false;
          }
          changed = overrideComponent(changed, name, value as number);
        }
      }
      if (corner.temp !== undefined && originalFormat === 'circuit-json') invalid('Temperature overrides require SPICE text input');
      if (corner.temp !== undefined && changed.input.format === 'spice-ts') {
        changed = { ...changed, options: { ...changed.options, temperature: corner.temp } };
      }
      if (corner.temp !== undefined && changed.input.format === 'spice') {
        const source = changed.input.source;
        const index = /^\s*\.end\s*(?:[;$].*)?$/im.exec(source)?.index ?? source.length;
        changed = { ...changed, input: { ...changed.input, source: source.slice(0, index) + `\n.temp ${corner.temp}\n` + source.slice(index) } };
      }
      const response = await execute(changed, multi ? named.map(m => m.measurement) : [args.measurement]);
      const content = response.structuredContent!;
      const measured = (content.measurements as ({ value: number; unit: string } | { error: unknown })[] | undefined)?.[0];
      if (multi && !response.isError) {
        const values = content.measurements;
        if (!Array.isArray(values) || values.length !== named.length) throw new Error('Missing measurement results');
        const results: NamedMeasurementResult[] = values.map((value, i) => {
          const id = named[i].id;
          if (!record(value) || 'error' in value || typeof value.value !== 'number' || !Number.isFinite(value.value) || typeof value.unit !== 'string') {
            return { id, error: record(value) && 'error' in value ? value.error : mapProtocolErrorV1(new Error('Invalid measurement result')) };
          }
          const summary = multiResult.summaries[i].summary;
          if (summary && summary.unit !== value.unit) return { id, error: mapProtocolErrorV1(new Error('Measurement unit changed between corners')) };
          const point = { name: corner.name, value: value.value };
          if (!summary) multiResult.summaries[i].summary = { min: point, max: point, spread: 0, unit: value.unit };
          else {
            if (value.value < summary.min.value) summary.min = point;
            if (value.value > summary.max.value) summary.max = point;
            summary.spread = summary.max.value - summary.min.value;
          }
          const limits = named[i].limits;
          return { id, value: value.value, unit: value.unit, ...(limits ? { withinLimits: (limits.min === undefined || value.value >= limits.min) && (limits.max === undefined || value.value <= limits.max) } : {}) };
        });
        multiResult.corners.push({ name: corner.name, status: 'complete', measurements: results });
        checkingLimits = true;
        check(currentResult());
        checkingLimits = false;
        continue;
      }
      if (response.isError) entry = { name: corner.name, status: 'failed', error: content.error };
      else if (!measured || 'error' in measured) entry = { name: corner.name, status: 'failed', error: measured && 'error' in measured ? measured.error : mapProtocolErrorV1(new Error('Missing measurement result')) };
      else entry = { name: corner.name, status: 'complete', ...measured };
    } catch (error) {
      if (checkingLimits) throw error;
      entry = { name: corner.name, status: 'failed', error: error instanceof ParameterOverrideError ? error.apiError : mapProtocolErrorV1(error) };
    }
    if (multi) {
      multiResult.corners.push(entry as MultiCornerResult);
      check(currentResult());
      continue;
    }
    result.corners.push(entry);
    if (entry.status === 'complete') {
      const point = { name: entry.name, value: entry.value };
      if (!result.summary) result.summary = { min: point, max: point, spread: 0, unit: entry.unit };
      else {
        if (entry.value < result.summary.min.value) result.summary.min = point;
        if (entry.value > result.summary.max.value) result.summary.max = point;
        result.summary.spread = result.summary.max.value - result.summary.min.value;
      }
    }
    check(currentResult());
  }
  return currentResult();
}
