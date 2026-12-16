import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { loadSourceMaps, mapFrame } from './source-mapping.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./profile-summary.mjs', import.meta.url));
test('CLI maps self time without losing raw frames or samples', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map'), input = join(dir, 'profile.json');
    writeFileSync(map, JSON.stringify({version: 3, sources: ['src.ts'], names: [], mappings: 'AAAA,K,CAAC'}));
    const url = pathToFileURL(js).href;
    const frames = [['a',url,0,0],['b',url,0,1],['gap',url,0,5],['native','node:internal/x',0,0],['idle','',-1,-1]];
    writeFileSync(input, JSON.stringify({nodes: frames.map(([functionName,url,lineNumber,columnNumber],i)=>({id:i+1,callFrame:{functionName,url,lineNumber,columnNumber}})), samples:[1,2,3,4,5], timeDeltas:[3,0,4,5,6]}));
    const run = spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    const result = JSON.parse(run.stdout);
    assert.equal(result.sourceMapping, 'available');
    assert.equal(result.sampleCount,5); assert.equal(result.totalSampledMicroseconds,18);
    assert.deepEqual(result.mappingCoverage, {mappedSampleCount:2,unmappedSampleCount:3,mappedSelfTimeMicroseconds:3,unmappedSelfTimeMicroseconds:15,selfTimeFraction:3/18});
    const mapped = result.mappedBuckets.find(b=>b.original);
    assert.equal(mapped.original.source, pathToFileURL(join(dir,'src.ts')).href);
    assert.equal(mapped.original.lineNumber,0); assert.equal(mapped.original.columnNumber,0);
    assert.equal(mapped.sampleCount,2); assert.equal(mapped.rawFrames.length,2);
    assert.equal(result.mappedBuckets.reduce((s,b)=>s+b.sampleCount,0),5);
    assert.equal(result.mappedBuckets.reduce((s,b)=>s+b.selfTimeMicroseconds,0),18);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('missing and malformed explicit maps fail clearly; zero time has null coverage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-errors-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map'), input = join(dir, 'profile.json');
    writeFileSync(input, JSON.stringify({nodes:[{id:1,callFrame:{functionName:'f',url:pathToFileURL(js).href,lineNumber:0,columnNumber:0}}],samples:[1],timeDeltas:[0]}));
    const run = () => spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
    assert.match(run().stderr, /source map .*ENOENT/);
    for (const bad of ['{', JSON.stringify({version:3,sources:['x'],names:[],mappings:'AAAA,!'})]) {
      writeFileSync(map,bad); const result = run();
      assert.notEqual(result.status,0); assert.match(result.stderr,/source map/);
    }
    writeFileSync(map,JSON.stringify({version:3,sources:['x'],names:[],mappings:'AAAA'}));
    const result = run(); assert.equal(result.status,0,result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.mappingCoverage.selfTimeFraction,null);
    assert.equal(summary.mappingCoverage.mappedSampleCount,1);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('CLI rejects semantically invalid mapping references and positions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-indices-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map'), input = join(dir, 'profile.json');
    writeFileSync(input, JSON.stringify({nodes:[{id:1,callFrame:{functionName:'f',url:pathToFileURL(js).href,lineNumber:0,columnNumber:0}}],samples:[1],timeDeltas:[1]}));
    for (const mappings of ['ACAA', 'ADAA', 'AAAAC', 'AAAAD', 'AADA', 'AAAD', 'D', 'AAAA,D', 'gggggggggggA']) {
      writeFileSync(map, JSON.stringify({version:3,sources:['x.ts'],names:[],mappings}));
      const result = spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
      assert.notEqual(result.status,0,`accepted ${mappings}`);
      assert.match(result.stderr,/source map .*invalid mappings/);
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('CLI accepts valid cumulative source and name deltas across lines', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-deltas-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map'), input = join(dir, 'profile.json');
    writeFileSync(map, JSON.stringify({version:3,sources:['a.ts','b.ts'],names:['a','b'],mappings:'ACAAC;ADAAD'}));
    const url = pathToFileURL(js).href;
    writeFileSync(input, JSON.stringify({nodes:[0,1].map((lineNumber,i)=>({id:i+1,callFrame:{functionName:'f',url,lineNumber,columnNumber:0}})),samples:[1,2],timeDeltas:[1,1]}));
    const result = spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.mappingCoverage.mappedSampleCount,2);
    assert.deepEqual(new Set(summary.mappedBuckets.map(b=>b.original.source)), new Set(['a.ts','b.ts'].map(s=>pathToFileURL(join(dir,s)).href)));
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('CLI maps unsigned VLQ boundary positions without overflow', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-vlq-boundary-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map'), input = join(dir, 'profile.json');
    const url = pathToFileURL(js).href;
    writeFileSync(input, JSON.stringify({nodes:[{id:1,callFrame:{functionName:'f',url,lineNumber:0,columnNumber:0}}],samples:[1],timeDeltas:[1]}));
    for (const [mappings, column] of [['AAAggggggC', 1073741824], ['AAA+/////D', 2147483647]]) {
      writeFileSync(map, JSON.stringify({version:3,sources:['x.ts'],names:[],mappings}));
      const result = spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
      const summary = JSON.parse(result.stdout);
      assert.equal(summary.mappingCoverage.mappedSampleCount,1);
      assert.equal(summary.mappedBuckets[0].original.columnNumber,column);
    }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

for (const [label, invalid] of [
  ['overflow', { mappings: 'AAAggggggE' }],
  ['negative zero', { mappings: 'ABAA' }],
  ['indexed map', { sections: [{ offset: { line: 0, column: 0 }, map: { version:3, sources:['x.ts'], names:[], mappings:'ACAA' } }] }],
]) test(`rejects ${label}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-invalid-'));
  try {
    const js = join(dir, 'out.js'), map = join(dir, 'out.js.map');
    const base = { version: 3, sources: ['x.ts'], names: [], mappings: 'AAAA' };
    writeFileSync(map, JSON.stringify({ ...base, ...invalid }));
    await assert.rejects(loadSourceMaps([[js, map]]), /source map/);
    writeFileSync(map, JSON.stringify(base));
    const maps = await loadSourceMaps([[js, map]]);
    assert.equal(mapFrame({url:pathToFileURL(js).href,lineNumber:0,columnNumber:0}, maps).columnNumber, 0);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('maps lexical and canonical script URLs and rejects alias collisions', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'source-map-symlink-')));
  try {
    const real = join(dir, 'real.mjs'), link = join(dir, 'link.mjs'), map = join(dir, 'out.map');
    writeFileSync(real, ''); symlinkSync(real, link);
    writeFileSync(map, JSON.stringify({version:3,sources:['x.ts'],names:[],mappings:'AAAA'}));
    const maps = await loadSourceMaps([[link,map]]);
    for (const js of [real, link]) {
      assert.equal(mapFrame({url:pathToFileURL(js).href,lineNumber:0,columnNumber:0}, maps).source, pathToFileURL(join(dir,'x.ts')).href);
    }
    await assert.rejects(loadSourceMaps([[link,map],[real,map]]), /duplicate map/);
    await assert.rejects(loadSourceMaps([[real,map],[link,map]]), /duplicate map/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('mapped ordering is deterministic and unmapped final segments stay unmapped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-map-last-'));
  try {
    const js = join(dir,'out.js'), map = join(dir,'out.js.map'), input = join(dir,'in.json');
    writeFileSync(map,JSON.stringify({version:3,sources:['x'],names:[],mappings:'AAAA,K'}));
    const url = pathToFileURL(js).href;
    const nodes = Array.from({length:18},(_,i)=>({id:i+1,callFrame:{functionName:`f${i}`,url,lineNumber:0,columnNumber:i+5}}));
    writeFileSync(input,JSON.stringify({nodes,samples:nodes.map(n=>n.id),timeDeltas:nodes.map(()=>1)}));
    const run = () => spawnSync(process.execPath,[cli,'--map',js,map,input],{encoding:'utf8'});
    const a=run(), b=run(); assert.equal(a.status,0,a.stderr); assert.equal(a.stdout,b.stdout);
    const result=JSON.parse(a.stdout); assert.equal(result.mappingCoverage.mappedSampleCount,0);
    assert.equal(result.mappedTop15.length,15); assert.equal(result.mappedBuckets.length,18);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
