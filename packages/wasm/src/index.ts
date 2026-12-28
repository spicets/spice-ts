import Ajv2020 from 'ajv/dist/2020.js';
import {
  protocolSchemasV1,
  sha256,
  sha256CanonicalJson,
  type AnalysisResultV1,
  type BackendV1,
  type DiagnosticV1,
  type FailureEnvelopeV1,
  type JsonObject,
  type PartialAnalysisV1,
  type ResolvedOptionsV1,
  type RunMetadataV1,
  type SimulationEventV1,
  type SimulationReadDataV1,
  type SimulationRequestV1,
  type SimulationResultV1,
  type SpiceApiErrorV1,
  type StreamTerminalV1,
  type SuccessEnvelopeV1,
} from '@spice-ts/core/protocol';
import { bundledWorker } from './build-manifest.js';
import { NUMERIC_WASM_LIMITS, validateNumericWasmModule } from './numeric-abi.js';
import { NumericBackendError, validateLinearOpWasmV1 } from './numeric-wasm.js';
import type { WorkerOperation, WorkerRequest, WorkerResponse } from './worker-protocol.js';

const PACKAGE_VERSION = '0.3.0';
const DEFAULT_CHUNK_POINTS = 256;
const WORKER_SHUTDOWN_GRACE_MS = 1000;
const ajv = new Ajv2020({ allErrors: true, strict: true });
for (const schema of Object.values(protocolSchemasV1)) ajv.addSchema(schema);
const validateRequestSchema = ajv.getSchema('https://spice-ts.dev/schemas/v1/simulation-request.schema.json');

export interface SpiceWorkerManifestV1 {
  schemaVersion: 1;
  engineBuildId: string;
  worker: { url: string; sha256: string };
  numericWasm?: {
    url: string;
    sha256: string;
    byteLength: number;
    engineBuildId: string;
  };
}

export interface WorkerLike {
  postMessage(message: unknown): void;
  onMessage(listener: (event: MessageEvent) => void): () => void;
  onError(listener: (event: ErrorEvent) => void): () => void;
  onExit?(listener: (code: number) => void): () => void;
  terminate(): void | Promise<number>;
}

export type WorkerFactory = (url: URL) => WorkerLike | Promise<WorkerLike>;

export interface CreateSpiceEngineOptions {
  backend: 'spice-ts-js' | 'spice-ts-wasm';
  /** Adaptive WASM diode/BJT/MOS1 transient point budget, including t=0. Default 4096. */
  maxPoints?: number;
  manifest?: SpiceWorkerManifestV1;
  manifestUrl?: string | URL;
  workerFactory?: WorkerFactory;
}

export interface RequestOptions {
  requestId: string;
}

export interface StreamOptions extends RequestOptions {
  chunkPoints?: number;
}

export interface ProtocolValidationResultV1 {
  status: 'valid';
  nodeCount: number;
  branchCount: number;
  analysisCount: number;
}

type ValidationEnvelope = SuccessEnvelopeV1<ProtocolValidationResultV1 & JsonObject> | FailureEnvelopeV1;
type SimulationEnvelope = SuccessEnvelopeV1<SimulationResultV1> | FailureEnvelopeV1;

export interface SpiceEngineCapabilitiesV1 {
  protocolVersions: readonly ['1'];
  nativeSchemaVersions: readonly ('1.0')[];
  backends: readonly BackendV1[];
  analyses: readonly ('op' | 'dc' | 'tran' | 'ac')[];
  determinism: readonly ['strict', 'relaxed'];
  streamChunkPoints: 256;
  engineBuildId: string;
  numericWasm?: {
    kernel: 'dense-gaussian-complex-f64-v2';
    abiVersion: 2;
    artifactSha256: string;
    artifactBytes: number;
    /** Native input is bounded by the numeric backend's supported features and limits. */
    inputFormats: readonly ['spice', 'spice-ts'];
    analyses: readonly ['op', 'dc', 'tran', 'ac'];
    devicesByAnalysis: {
      op: readonly ['R', 'C', 'I', 'V', 'G', 'F', 'E', 'H', 'D', 'Q', 'M', 'J', 'S', 'W'];
      dc: readonly ['R', 'C', 'I', 'V', 'D', 'J', 'S', 'W'];
      tran: readonly ['R', 'C', 'L', 'I', 'V', 'H', 'J', 'S', 'W'];
      ac: readonly ['R', 'C', 'L', 'I', 'V', 'D', 'Q', 'M', 'J', 'S', 'W'];
    };
    measurements: readonly ['tran:find-at', 'tran:avg', 'tran:min', 'tran:max', 'tran:rms', 'dc:find-at'];
    fallback: 'reject';
    limits: typeof NUMERIC_WASM_LIMITS;
  };
}

export interface SpiceEngine {
  readonly capabilities: SpiceEngineCapabilitiesV1;
  validate(request: SimulationRequestV1, options: RequestOptions): Promise<ValidationEnvelope>;
  simulate(request: SimulationRequestV1, options: RequestOptions): Promise<SimulationEnvelope>;
  simulateStream(request: SimulationRequestV1, options: StreamOptions): AsyncGenerator<SimulationReadDataV1>;
  cancel(requestId: string): Promise<{ requestId: string; status: 'cancelling' | 'not-found' }>;
  close(): Promise<void>;
}

export class SpiceEngineError extends Error {
  constructor(readonly error: SpiceApiErrorV1) {
    super(error.message);
    this.name = 'SpiceEngineError';
  }
}

interface ActiveJob {
  cancel(): void;
}

interface StreamJobState {
  cancelled: boolean;
}

export async function createSpiceEngine(options: CreateSpiceEngineOptions): Promise<SpiceEngine> {
  if (options.maxPoints !== undefined && (!Number.isSafeInteger(options.maxPoints) || options.maxPoints < 1)) {
    throw new RangeError('maxPoints must be a positive safe integer');
  }
  if (options.backend !== 'spice-ts-js' && options.backend !== 'spice-ts-wasm') {
    throw backendUnavailable(String(options.backend));
  }
  const backend = options.backend;

  const usesBundledManifest = options.manifest === undefined && options.manifestUrl === undefined;
  const manifest = options.manifest ?? await loadManifest(options.manifestUrl ?? defaultManifestUrl());
  validateManifest(manifest);
  if (usesBundledManifest && (!bundledWorker || manifest.engineBuildId !== bundledWorker.engineBuildId
    || manifest.worker.sha256 !== bundledWorker.sha256
    || manifest.numericWasm?.engineBuildId !== bundledWorker.numericEngineBuildId
    || manifest.numericWasm?.sha256 !== bundledWorker.numericSha256
    || manifest.numericWasm?.byteLength !== bundledWorker.numericByteLength)) {
    throw backendUnavailable(backend, 'The worker build manifest does not match the facade build');
  }
  const assetUrl = new URL(manifest.worker.url, options.manifestUrl ?? defaultManifestUrl());
  const workerBytes = await loadBytes(assetUrl).catch(() => {
    throw backendUnavailable(backend, 'The module-worker asset could not be loaded');
  });
  const observedSha256 = sha256(workerBytes);
  if (observedSha256 !== manifest.worker.sha256) {
    throw backendUnavailable(backend, 'The module-worker checksum does not match the build manifest', {
      expectedSha256: manifest.worker.sha256,
      observedSha256,
    });
  }
  const verifiedWorker = verifiedWorkerUrl(workerBytes);
  let wasmBytes: Uint8Array | undefined;
  if (backend === 'spice-ts-wasm') {
    const numeric = manifest.numericWasm;
    if (!numeric) throw backendUnavailable(backend, 'The numeric WebAssembly artifact is missing from the manifest');
    const numericUrl = new URL(numeric.url, options.manifestUrl ?? defaultManifestUrl());
    wasmBytes = await loadBytes(numericUrl).catch(() => {
      throw backendUnavailable(backend, 'The numeric WebAssembly artifact could not be loaded');
    });
    const observedNumericSha256 = sha256(wasmBytes);
    if (wasmBytes.byteLength !== numeric.byteLength || observedNumericSha256 !== numeric.sha256) {
      throw backendUnavailable(backend, 'The numeric WebAssembly artifact does not match the build manifest', {
        expectedSha256: numeric.sha256,
        observedSha256: observedNumericSha256,
        expectedBytes: numeric.byteLength,
        observedBytes: wasmBytes.byteLength,
      });
    }
    try {
      await validateNumericWasmModule(await WebAssembly.compile(wasmBytes.slice().buffer as ArrayBuffer));
    } catch (error) {
      if (error instanceof SpiceEngineError) throw error;
      throw backendUnavailable(backend, 'The numeric WebAssembly artifact could not be compiled');
    }
  }

  const factory = options.workerFactory ?? defaultWorkerFactory;
  const jobs = new Map<string, ActiveJob>();
  const pendingRequests = new Set<Promise<ValidationEnvelope | SimulationEnvelope>>();
  let shutdownFailed = false;
  const terminateWorker = async (worker: WorkerLike): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve(worker.terminate()),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Worker shutdown timed out')), WORKER_SHUTDOWN_GRACE_MS);
        }),
      ]);
    } catch (error) {
      shutdownFailed = true;
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  let closed = false;
  let operationId = 0;

  const capabilities: SpiceEngineCapabilitiesV1 = Object.freeze({
    protocolVersions: ['1'],
    nativeSchemaVersions: ['1.0'] as const,
    backends: [backend] as readonly BackendV1[],
    analyses: backend === 'spice-ts-js'
      ? ['op', 'dc', 'tran', 'ac'] as const
      : ['op', 'dc', 'tran', 'ac'] as const,
    determinism: ['strict', 'relaxed'],
    streamChunkPoints: DEFAULT_CHUNK_POINTS,
    engineBuildId: backend === 'spice-ts-js' ? manifest.engineBuildId : manifest.numericWasm!.engineBuildId,
    ...(backend === 'spice-ts-wasm' ? {
      numericWasm: {
        kernel: 'dense-gaussian-complex-f64-v2' as const,
        abiVersion: 2 as const,
        artifactSha256: manifest.numericWasm!.sha256,
        artifactBytes: manifest.numericWasm!.byteLength,
        inputFormats: ['spice', 'spice-ts'] as const,
        analyses: ['op', 'dc', 'tran', 'ac'] as const,
        devicesByAnalysis: {
          op: ['R', 'C', 'I', 'V', 'G', 'F', 'E', 'H', 'D', 'Q', 'M', 'J', 'S', 'W'] as const,
          dc: ['R', 'C', 'I', 'V', 'D', 'J', 'S', 'W'] as const,
          tran: ['R', 'C', 'L', 'I', 'V', 'H', 'J', 'S', 'W'] as const,
          ac: ['R', 'C', 'L', 'I', 'V', 'D', 'Q', 'M', 'J', 'S', 'W'] as const,
        },
        measurements: ['tran:find-at', 'tran:avg', 'tran:min', 'tran:max', 'tran:rms', 'dc:find-at'] as const,
        fallback: 'reject' as const,
        limits: NUMERIC_WASM_LIMITS,
      },
    } : {}),
  } as const);

  const executeRequest = async (
    operation: WorkerOperation,
    request: SimulationRequestV1,
    requestId: string,
    streamState?: StreamJobState,
  ): Promise<ValidationEnvelope | SimulationEnvelope> => {
    if (closed) return failure(requestId, transportError('BACKEND_UNAVAILABLE', 'The spice engine is closed'), request, manifest, backend);
    if (!validateRequestSchema?.(request)) return invalidRequestFailure(requestId, validateRequestSchema?.errors ?? []);
    const rejected = rejectedBackend(request, requestId, manifest, backend);
    if (rejected) return rejected;
    if (shutdownFailed) return failure(requestId, transportError('BACKEND_UNAVAILABLE', 'The module worker could not be terminated'), request, manifest, backend);
    if (jobs.has(requestId)) return failure(requestId, transportError('INVALID_REQUEST', `Request '${requestId}' is already active`), request, manifest, backend);

    // Keep timed requests in their worker. Only return selector errors after the
    // normal preparation has established the same validation precedence.
    if (backend === 'spice-ts-wasm') {
      try {
        if (isSmallMissingDcVoltage(request)) {
          validateLinearOpWasmV1(request);
        }
      } catch (error) {
        if (error instanceof NumericBackendError && error.error.code === 'INVALID_REQUEST'
          && typeof error.error.details.path === 'string' && error.error.details.path.startsWith('/outputs/')) {
          return failure(requestId, error.error, request, manifest, backend);
        }
      }
    }

    let cancellationRequested = false;
    let cancelCurrent = (): void => {
      cancellationRequested = true;
      if (streamState) streamState.cancelled = true;
    };
    jobs.set(requestId, { cancel: () => cancelCurrent() });

    let worker: WorkerLike;
    try {
      worker = await factory(verifiedWorker.url);
    } catch {
      jobs.delete(requestId);
      return failure(
        requestId,
        cancellationRequested
          ? cancelledError()
          : transportError('BACKEND_UNAVAILABLE', 'The module worker could not be constructed'),
        request,
        manifest,
        backend,
      );
    }
    if (cancellationRequested) {
      jobs.delete(requestId);
      try {
        await terminateWorker(worker);
      } catch {
        return failure(requestId, transportError('BACKEND_UNAVAILABLE', 'The module worker could not be terminated'), request, manifest, backend);
      }
      return failure(requestId, cancelledError(), request, manifest, backend);
    }

    const id = ++operationId;
    return new Promise(resolve => {
      let settled = false;
      let removeMessage = (): void => {};
      let removeError = (): void => {};
      let removeExit = (): void => {};
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const cleanup = async (preserveJob = false): Promise<void> => {
        if (deadline) clearTimeout(deadline);
        removeMessage();
        removeError();
        removeExit();
        if (!preserveJob) jobs.delete(requestId);
        await terminateWorker(worker);
      };
      const finish = (value: ValidationEnvelope | SimulationEnvelope, preserveJob = false): void => {
        if (settled) return;
        settled = true;
        // Wait for asynchronous shutdown up to the cleanup grace period.
        void cleanup(preserveJob).then(() => resolve(value), () => {
          if (preserveJob) jobs.delete(requestId);
          resolve(failure(requestId, transportError('BACKEND_UNAVAILABLE', 'The module worker could not be terminated'), request, manifest, backend));
        });
      };
      const onMessage = (event: MessageEvent): void => {
        const response = event.data as WorkerResponse;
        if (response.id !== id) return;
        if (!response.ok) {
          finish(failure(requestId, response.error as SpiceApiErrorV1, request, manifest, backend));
          return;
        }
        if (operation === 'validate') {
          finish(success(requestId, response.data as ProtocolValidationResultV1 & JsonObject, request, manifest, backend));
        } else {
          if (streamState) cancelCurrent = () => { streamState.cancelled = true; };
          finish(success(requestId, response.data as SimulationResultV1, request, manifest, backend), streamState !== undefined);
        }
      };
      const onError = (event: ErrorEvent): void => {
        finish(failure(requestId, transportError('BACKEND_UNAVAILABLE', event.message || 'The module worker failed'), request, manifest, backend));
      };
      const onExit = (code: number): void => {
        finish(failure(requestId, transportError('BACKEND_UNAVAILABLE', `The module worker exited before replying (code ${code})`), request, manifest, backend));
      };
      removeMessage = worker.onMessage(onMessage);
      removeError = worker.onError(onError);
      removeExit = worker.onExit?.(onExit) ?? removeExit;
      const maxWallTimeMs = request.options?.limits?.maxWallTimeMs;
      if (maxWallTimeMs !== undefined) {
        deadline = setTimeout(() => {
          finish(failure(
            requestId,
            resourceLimitError('maxWallTimeMs', maxWallTimeMs, maxWallTimeMs),
            request,
            manifest,
            backend,
          ));
        }, maxWallTimeMs);
      }
      cancelCurrent = () => {
        if (streamState) streamState.cancelled = true;
        finish(failure(requestId, cancelledError(), request, manifest, backend));
      };
      const message: WorkerRequest = { id, operation, backend, request, maxPoints: options.maxPoints, ...(wasmBytes ? { wasmBytes } : {}) };
      worker.postMessage(message);
    });
  };

  const execute = (
    operation: WorkerOperation,
    request: SimulationRequestV1,
    requestId: string,
    streamState?: StreamJobState,
  ): Promise<ValidationEnvelope | SimulationEnvelope> => {
    const pending = executeRequest(operation, request, requestId, streamState);
    pendingRequests.add(pending);
    void pending.then(() => pendingRequests.delete(pending), () => pendingRequests.delete(pending));
    return pending;
  };

  const engine: SpiceEngine = {
    capabilities,
    validate: (request, requestOptions) => execute('validate', request, requestOptions.requestId) as Promise<ValidationEnvelope>,
    simulate: (request, requestOptions) => execute('simulate', request, requestOptions.requestId) as Promise<SimulationEnvelope>,
    async *simulateStream(request, streamOptions) {
      const chunkPoints = streamOptions.chunkPoints ?? DEFAULT_CHUNK_POINTS;
      if (!Number.isInteger(chunkPoints) || chunkPoints <= 0) {
        yield failedRead(failure(streamOptions.requestId, transportError('INVALID_REQUEST', 'chunkPoints must be a positive integer'), request, manifest, backend));
        return;
      }
      const streamState: StreamJobState = { cancelled: false };
      const envelope = await execute('simulate', request, streamOptions.requestId, streamState) as SimulationEnvelope;
      if (!envelope.ok) {
        yield failedRead(envelope);
        return;
      }

      const emitted: SimulationEventV1[] = [];
      let pending: SimulationEventV1[] = [];
      let emittedPointCount = 0;
      try {
        if (streamState.cancelled) {
          yield cancelledRead(streamOptions.requestId, request, manifest, emitted, backend);
          return;
        }
        if (envelope.data.analyses.some(analysis => analysis.type === 'noise')) {
          yield failedRead(failure(streamOptions.requestId, {
            code: 'UNSUPPORTED_FEATURE', message: 'Noise analysis streaming is not supported',
            retryable: false, phase: 'validation', details: { feature: 'noise-streaming' },
          }, request, manifest, backend));
          return;
        }
        if (envelope.data.analyses.some(analysis => analysis.type === 'disto')) {
          yield failedRead(failure(streamOptions.requestId, {
            code: 'UNSUPPORTED_FEATURE', message: 'Distortion analysis streaming is not supported',
            retryable: false, phase: 'validation', details: { feature: 'disto-streaming' },
          }, request, manifest, backend));
          return;
        }
        for (const event of resultEvents(envelope.data)) {
          if (streamState.cancelled) {
            yield cancelledRead(streamOptions.requestId, request, manifest, emitted, backend);
            return;
          }
          pending.push(event);
          if (event.type === 'point') emittedPointCount++;
          if (event.type === 'point' && emittedPointCount % chunkPoints === 0) {
            emitted.push(...pending);
            const events = pending;
            pending = [];
            yield { status: 'running', events, nextCursor: String(emittedPointCount) };
          }
        }
        if (streamState.cancelled) {
          yield cancelledRead(streamOptions.requestId, request, manifest, emitted, backend);
          return;
        }
        emitted.push(...pending);
        yield { status: 'complete', events: pending, nextCursor: null, terminal: envelope };
      } finally {
        jobs.delete(streamOptions.requestId);
      }
    },
    async cancel(requestId) {
      const job = jobs.get(requestId);
      if (!job) return { requestId, status: 'not-found' };
      job.cancel();
      return { requestId, status: 'cancelling' };
    },
    async close() {
      closed = true;
      for (const job of jobs.values()) job.cancel();
      // Includes requests still constructing a worker when close() cancelled
      // them, as well as workers currently completing asynchronous shutdown.
      await Promise.allSettled(pendingRequests);
      jobs.clear();
      verifiedWorker.dispose();
      if (shutdownFailed) {
        throw new SpiceEngineError(transportError('BACKEND_UNAVAILABLE', 'The module worker could not be terminated'));
      }
    },
  };
  return engine;
}

function resultEvents(result: SimulationResultV1): SimulationEventV1[] {
  const events: SimulationEventV1[] = [];
  for (const analysis of result.analyses) {
    if (analysis.type === 'noise') throw new Error('Noise analysis is not streamable');
    if (analysis.type === 'disto') throw new Error('Distortion analysis is not streamable');
    const common = { analysisIndex: analysis.analysisIndex, ...(analysis.step ? { step: analysis.step } : {}) };
    events.push({ type: 'analysis-start', analysis: analysis.type, ...common });
    const points = analysisPoints(analysis);
    points.forEach((point, pointIndex) => events.push({ type: 'point', ...common, pointIndex, point }));
    events.push({ type: 'analysis-end', analysis: analysis.type, ...common, pointCount: points.length });
  }
  return events;
}

function analysisPoints(analysis: Exclude<AnalysisResultV1, { type: 'noise' | 'disto' }>): Array<Extract<SimulationEventV1, { type: 'point' }>['point']> {
  switch (analysis.type) {
    case 'op':
    case 'tf': return [];
    case 'dc': return analysis.axis.values.map((value, index) => ({
      type: 'dc', axis: { name: analysis.axis.name, unit: analysis.axis.unit, value },
      voltagesV: indexedRecord(analysis.voltagesV, index), currentsA: indexedRecord(analysis.currentsA, index),
    }));
    case 'tran': return analysis.timeS.map((timeS, index) => ({
      type: 'tran', timeS, voltagesV: indexedRecord(analysis.voltagesV, index), currentsA: indexedRecord(analysis.currentsA, index),
    }));
    case 'ac': return analysis.frequencyHz.map((frequencyHz, index) => ({
      type: 'ac', frequencyHz,
      voltagePhasors: indexedRecord(analysis.voltagePhasors, index),
      currentPhasors: indexedRecord(analysis.currentPhasors, index),
    }));
  }
}

function indexedRecord<T>(record: Record<string, T[]>, index: number): Record<string, T> {
  return Object.fromEntries(Object.entries(record).map(([key, values]) => [key, values[index]! ]));
}

function cancelledRead(
  requestId: string,
  request: SimulationRequestV1,
  manifest: SpiceWorkerManifestV1,
  events: SimulationEventV1[],
  backend: BackendV1,
): SimulationReadDataV1 {
  const terminal: StreamTerminalV1 = {
    ...failure(requestId, cancelledError(), request, manifest, backend),
    partial: {
      status: 'partial',
      analyses: partialAnalyses(events),
      partialEventSha256: sha256CanonicalJson(events.filter(event => event.type === 'point')),
    },
  };
  return { status: 'cancelled', events: [], nextCursor: null, terminal };
}

function failedRead(envelope: FailureEnvelopeV1): SimulationReadDataV1 {
  const terminal: StreamTerminalV1 = {
    ...envelope,
    partial: { status: 'partial', analyses: [], partialEventSha256: sha256CanonicalJson([]) },
  };
  return { status: envelope.error.code === 'CANCELLED' ? 'cancelled' : 'failed', events: [], nextCursor: null, terminal };
}

function partialAnalyses(events: SimulationEventV1[]): PartialAnalysisV1[] {
  const analyses = new Map<string, PartialAnalysisV1>();
  for (const event of events) {
    if (event.type === 'diagnostic') continue;
    const key = `${event.analysisIndex}:${event.step?.index ?? ''}`;
    if (event.type === 'analysis-start' && event.analysis !== 'op' && event.analysis !== 'tf') {
      analyses.set(key, {
        analysis: event.analysis, analysisIndex: event.analysisIndex,
        ...(event.step ? { step: event.step } : {}), emittedPointCount: 0, complete: false,
      });
    } else if (event.type === 'point') {
      const analysis = analyses.get(key);
      if (analysis) analysis.emittedPointCount++;
    } else if (event.type === 'analysis-end') {
      const analysis = analyses.get(key);
      if (analysis) analysis.complete = true;
    }
  }
  return [...analyses.values()];
}

function isSmallMissingDcVoltage(request: SimulationRequestV1): boolean {
  if (request.input.format !== 'spice-ts' || request.options?.limits?.maxWallTimeMs !== undefined) return false;
  const document = request.input.document;
  // Bound synchronous preparation; larger documents stay on the worker path.
  if (document.analyses?.length !== 1 || document.analyses[0]?.type !== 'dc'
    || !Array.isArray(document.circuit?.components) || document.circuit.components.length > 32
    || JSON.stringify(document).length > 4096 || !Array.isArray(request.outputs)) return false;
  const nets = new Set(document.circuit.components.flatMap(component => component.ports.map(port => port.net.toLowerCase())));
  return request.outputs.some(output => {
    const match = /^v\(([^\s(),]+)\)$/i.exec(output);
    return match !== null && !nets.has(match[1]!.toLowerCase());
  });
}

function rejectedBackend(
  request: SimulationRequestV1,
  requestId: string,
  manifest: SpiceWorkerManifestV1,
  selectedBackend: BackendV1,
): FailureEnvelopeV1 | undefined {
  const backend = (request.options as { backend?: string } | undefined)?.backend;
  if (backend === undefined || backend === selectedBackend) return undefined;
  return failure(requestId, transportError('BACKEND_UNAVAILABLE', `Protocol backend '${backend}' is not available in this engine`, { backend }), request, manifest, selectedBackend);
}

function invalidRequestFailure(
  requestId: string,
  errors: readonly { instancePath?: string; keyword?: string }[],
): FailureEnvelopeV1 {
  return {
    apiVersion: '1', ok: false, requestId, diagnostics: [],
    error: {
      code: 'INVALID_REQUEST', message: 'The protocol request does not match the v1 schema',
      retryable: false, phase: 'validation',
      details: {
        errors: errors.slice(0, 16).map(error => ({
          path: error.instancePath ?? '', keyword: error.keyword ?? 'schema',
        })),
      },
    },
  };
}

function success<T extends JsonObject | SimulationResultV1>(
  requestId: string,
  data: T,
  request: SimulationRequestV1,
  manifest: SpiceWorkerManifestV1,
  backend: BackendV1,
): SuccessEnvelopeV1<T> {
  return {
    apiVersion: '1', ok: true, requestId, data, diagnostics: [],
    metadata: metadata(request, manifest, sha256CanonicalJson(data), backend),
  };
}

function failure(
  requestId: string,
  error: SpiceApiErrorV1,
  request: SimulationRequestV1,
  manifest: SpiceWorkerManifestV1,
  backend: BackendV1,
): FailureEnvelopeV1 {
  return {
    apiVersion: '1', ok: false, requestId, error, diagnostics: [],
    metadata: {
      protocolVersion: '1', spiceTsVersion: PACKAGE_VERSION,
      engineBuildId: backend === 'spice-ts-js' ? manifest.engineBuildId : manifest.numericWasm!.engineBuildId,
      backend, backendVersion: PACKAGE_VERSION,
      resolvedOptions: resolvedOptions(request, backend), inputSha256: sha256CanonicalJson(request.input),
      runtime: runtime(), architecture: architecture(), determinism: request.options?.determinism ?? 'strict',
    },
  };
}

function metadata(request: SimulationRequestV1, manifest: SpiceWorkerManifestV1, resultSha256: string, backend: BackendV1): RunMetadataV1 {
  return {
    protocolVersion: '1',
    ...(request.input.format === 'spice-ts' ? { nativeSchemaVersion: '1.0' as const } : {}),
    spiceTsVersion: PACKAGE_VERSION,
    engineBuildId: backend === 'spice-ts-js' ? manifest.engineBuildId : manifest.numericWasm!.engineBuildId,
    backend,
    backendVersion: PACKAGE_VERSION,
    resolvedOptions: resolvedOptions(request, backend),
    inputSha256: sha256CanonicalJson(request.input),
    resultSha256,
    runtime: runtime(),
    architecture: architecture(),
    determinism: request.options?.determinism ?? 'strict',
  };
}

function resolvedOptions(request: SimulationRequestV1, backend: BackendV1): ResolvedOptionsV1 {
  const options = request.options;
  return {
    backend, abstol: options?.abstol ?? 1e-12, vntol: options?.vntol ?? 1e-6,
    reltol: options?.reltol ?? 1e-3, maxIterations: options?.maxIterations ?? 100,
    maxTransientIterations: options?.maxTransientIterations ?? 100,
    maxTimestep: options?.maxTimestep ?? Number.MAX_VALUE,
    integrationMethod: options?.integrationMethod ?? 'trapezoidal', trtol: options?.trtol ?? 7,
    gmin: options?.gmin ?? 0, determinism: options?.determinism ?? 'strict',
    ...(options?.limits ? { limits: options.limits } : {}),
  };
}

function runtime(): { family: string; version: string } {
  if (typeof process !== 'undefined' && process.versions?.node) return { family: 'node', version: process.versions.node };
  return { family: 'browser', version: 'unknown' };
}

function architecture(): string {
  return typeof process !== 'undefined' && process.arch ? process.arch : 'browser';
}

function cancelledError(): SpiceApiErrorV1 {
  return { code: 'CANCELLED', message: 'The protocol request was cancelled', retryable: true, phase: 'solve', details: {} };
}

function transportError(code: 'INVALID_REQUEST' | 'BACKEND_UNAVAILABLE', message: string, details: JsonObject = {}): SpiceApiErrorV1 {
  return { code, message, retryable: false, phase: 'transport', details };
}

function resourceLimitError(limit: string, configured: number, observed: number): SpiceApiErrorV1 {
  return {
    code: 'RESOURCE_LIMIT', message: `Resource limit '${limit}' exceeded`, retryable: false,
    phase: 'solve', details: { limit, configured, observed },
  };
}

function backendUnavailable(backend: string, message = `Protocol backend '${backend}' is not available`, details: JsonObject = {}): SpiceEngineError {
  return new SpiceEngineError(transportError('BACKEND_UNAVAILABLE', message, { backend, ...details }));
}

function validateManifest(manifest: SpiceWorkerManifestV1): void {
  if (manifest.schemaVersion !== 1 || !/^spice-ts-js-[0-9a-f]{16}$/.test(manifest.engineBuildId)
    || !/^[0-9a-f]{64}$/.test(manifest.worker.sha256)) {
    throw backendUnavailable('spice-ts-js', 'The worker build manifest is invalid');
  }
  if (manifest.engineBuildId !== `spice-ts-js-${manifest.worker.sha256.slice(0, 16)}`) {
    throw backendUnavailable('spice-ts-js', 'The worker build ID does not match its asset checksum');
  }
  const numeric = manifest.numericWasm;
  if (numeric && (!/^[0-9a-f]{64}$/.test(numeric.sha256)
    || !Number.isInteger(numeric.byteLength) || numeric.byteLength <= 0
    || numeric.engineBuildId !== `spice-ts-wasm-${numeric.sha256.slice(0, 16)}`)) {
    throw backendUnavailable('spice-ts-wasm', 'The numeric WebAssembly manifest entry is invalid');
  }
}

async function loadManifest(url: string | URL): Promise<SpiceWorkerManifestV1> {
  try {
    return JSON.parse(new TextDecoder().decode(await loadBytes(new URL(url)))) as SpiceWorkerManifestV1;
  } catch (error) {
    if (error instanceof SpiceEngineError) throw error;
    throw backendUnavailable('spice-ts-js', 'The worker build manifest could not be loaded');
  }
}

async function loadBytes(url: URL): Promise<Uint8Array> {
  if (url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return new Uint8Array(await readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

function verifiedWorkerUrl(bytes: Uint8Array): { url: URL; dispose(): void } {
  if (typeof process !== 'undefined' && process.versions?.node) {
    return {
      url: new URL(`data:text/javascript;base64,${Buffer.from(bytes).toString('base64')}`),
      dispose: () => {},
    };
  }
  const objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: 'text/javascript' }));
  return { url: new URL(objectUrl), dispose: () => URL.revokeObjectURL(objectUrl) };
}

function defaultManifestUrl(): URL {
  return import.meta.url.includes('/src/')
    ? new URL('../dist/manifest.json', import.meta.url)
    : new URL('./manifest.json', import.meta.url);
}

async function defaultWorkerFactory(url: URL): Promise<WorkerLike> {
  if (typeof Worker !== 'undefined') {
    const worker = new Worker(url, { type: 'module' });
    return {
      postMessage: message => worker.postMessage(message),
      onMessage(listener) {
        worker.addEventListener('message', listener);
        return () => worker.removeEventListener('message', listener);
      },
      onError(listener) {
        worker.addEventListener('error', listener);
        return () => worker.removeEventListener('error', listener);
      },
      terminate: () => worker.terminate(),
    };
  }
  const { Worker: NodeWorker } = await import('node:worker_threads');
  const worker = new NodeWorker(url);
  return {
    postMessage: message => worker.postMessage(message),
    onMessage(listener) {
      const wrapped = (data: unknown): void => listener({ data } as MessageEvent);
      worker.on('message', wrapped);
      return () => worker.off('message', wrapped);
    },
    onError(listener) {
      const wrapped = (error: Error): void => listener({ message: error.message } as ErrorEvent);
      worker.on('error', wrapped);
      return () => worker.off('error', wrapped);
    },
    onExit(listener) {
      worker.on('exit', listener);
      return () => worker.off('exit', listener);
    },
    terminate: () => worker.terminate(),
  };
}