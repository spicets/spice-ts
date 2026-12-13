import { readFile, realpath } from 'node:fs/promises';
import { SourceMap } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Explicit pairs avoid guessing sourceMappingURL or fetching maps over the network.
export async function loadSourceMaps(pairs) {
  const maps = new Map();
  for (const [js, path] of pairs) {
    const key = pathToFileURL(resolve(js)).href;
    try {
      // Profiles normally use real paths, but callers may pass a symlink.
      // Preserve the lexical URL too, including for not-yet-built scripts.
      let canonical;
      try { canonical = pathToFileURL(await realpath(resolve(js))).href; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const keys = new Set([key, ...(canonical ? [canonical] : [])]);
      if ([...keys].some(alias => maps.has(alias))) throw Error(`duplicate map for ${js}`);
      const payload = JSON.parse(await readFile(path, 'utf8'));
      if ('sections' in payload) throw Error('indexed source maps are unsupported');
      if (payload.version !== 3 || !Array.isArray(payload.sources) || !payload.sources.every(s => typeof s === 'string') || !Array.isArray(payload.names) || !payload.names.every(s => typeof s === 'string') || typeof payload.mappings !== 'string' || (payload.sourceRoot !== undefined && typeof payload.sourceRoot !== 'string')) throw Error('invalid source map fields');
      // Validate segment structure; Node's decoder silently accepts invalid characters.
      const vlq = '[g-z0-9+/]*[A-Za-f]';
      const segment = new RegExp(`^(?:${vlq})(?:(?:${vlq}){3}(?:${vlq})?)?$`);
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      let source = 0, originalLine = 0, originalColumn = 0, name = 0;
      for (const line of payload.mappings.split(';')) {
        let generatedColumn = 0;
        if (!line) continue;
        for (const part of line.split(',')) {
          if (!segment.test(part)) throw Error('invalid mappings');
          const values = [];
          let value = 0, factor = 1;
          for (const char of part) {
            const digit = alphabet.indexOf(char);
            value += (digit % 32) * factor;
            // The unsigned 32-bit VLQ includes the sign bit; larger encodings wrap in Node.
            if (value > 0xffffffff || factor > 0x40000000) throw Error('invalid mappings');
            if (digit >= 32) {
              factor *= 32;
              if (!Number.isSafeInteger(factor)) throw Error('invalid mappings');
            } else {
              if (value === 1) throw Error('invalid mappings'); // negative zero differs in Node
              values.push((value % 2 ? -1 : 1) * Math.floor(value / 2));
              value = 0; factor = 1;
            }
          }
          generatedColumn += values[0];
          if (!Number.isSafeInteger(generatedColumn) || values[0] < 0) throw Error('invalid mappings');
          if (values.length > 1) {
            source += values[1]; originalLine += values[2]; originalColumn += values[3];
            if (!Number.isSafeInteger(source) || source < 0 || source >= payload.sources.length || !Number.isSafeInteger(originalLine) || originalLine < 0 || !Number.isSafeInteger(originalColumn) || originalColumn < 0) throw Error('invalid mappings');
            if (values.length === 5) {
              name += values[4];
              if (!Number.isSafeInteger(name) || name < 0 || name >= payload.names.length) throw Error('invalid mappings');
            }
          }
        }
      }
      // A trailing semicolon makes Node decode the final segment, including an
      // unmapped final segment. It does not add a generated mapping.
      const map = new SourceMap({ ...payload, mappings: payload.mappings + ';' });
      const entry = { map, base: pathToFileURL(resolve(path)).href, root: payload.sourceRoot || '' };
      for (const alias of keys) maps.set(alias, entry);
    } catch (error) { throw Error(`source map ${path}: ${error.message}`); }
  }
  return maps;
}

export function mapFrame(frame, maps) {
  if (!frame.url.startsWith('file:') || frame.lineNumber < 0 || frame.columnNumber < 0) return null;
  const entry = maps.get(frame.url);
  if (!entry) return null;
  const pos = entry.map.findEntry(frame.lineNumber, frame.columnNumber);
  if (pos.generatedLine !== frame.lineNumber || typeof pos.originalSource !== 'string' || !Number.isSafeInteger(pos.originalLine) || pos.originalLine < 0 || !Number.isSafeInteger(pos.originalColumn) || pos.originalColumn < 0) return null;
  const root = entry.root ? new URL(entry.root.endsWith('/') ? entry.root : entry.root + '/', entry.base) : entry.base;
  return { source: new URL(pos.originalSource, root).href, lineNumber: pos.originalLine, columnNumber: pos.originalColumn };
}

export function mappedSummary(summary, maps) {
  const groups = new Map();
  let mappedSampleCount = 0, mappedSelfTimeMicroseconds = 0;
  for (const raw of summary.buckets) {
    const original = mapFrame(raw, maps);
    const key = JSON.stringify(original ? ['mapped', original.source, original.lineNumber, original.columnNumber] : ['raw', raw.functionName, raw.url, raw.lineNumber, raw.columnNumber]);
    let bucket = groups.get(key);
    if (!bucket) { bucket = { original, selfTimeMicroseconds: 0, sampleCount: 0, rawFrames: [] }; groups.set(key, bucket); }
    bucket.rawFrames.push(raw);
    bucket.sampleCount += raw.sampleCount;
    bucket.selfTimeMicroseconds += raw.selfTimeMicroseconds;
    if (original) { mappedSampleCount += raw.sampleCount; mappedSelfTimeMicroseconds += raw.selfTimeMicroseconds; }
  }
  const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  const mappedBuckets = [...groups.entries()].sort((a,b) => b[1].selfTimeMicroseconds - a[1].selfTimeMicroseconds || compare(a[0],b[0])).map(([,value]) => value);
  return { ...summary, sourceMapping: 'available', mappingCoverage: { mappedSampleCount, unmappedSampleCount: summary.sampleCount - mappedSampleCount, mappedSelfTimeMicroseconds, unmappedSelfTimeMicroseconds: summary.totalSampledMicroseconds - mappedSelfTimeMicroseconds, selfTimeFraction: summary.totalSampledMicroseconds ? mappedSelfTimeMicroseconds / summary.totalSampledMicroseconds : null }, mappedBuckets, mappedTop15: mappedBuckets.slice(0,15) };
}
