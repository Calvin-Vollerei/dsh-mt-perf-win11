import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {
  computeTopology,
  detectTopologySync,
  queryWindowsTopology,
  refineTopologyWithWindows,
  backgroundWorkerCount,
  describeTopology,
} from '../lib/topology.js';

test('Intel 12th Gen+ hybrid formula derives P and E counts from a generic fixture', () => {
  const physical = 12;
  const logical = 16;
  const t = computeTopology({ model: '13th Gen Intel Core Generic Fixture', physicalCores: physical, logicalCores: logical, source: 'test' });
  assert.equal(t.pCores, logical - physical);
  assert.equal(t.eCores, physical - t.pCores);
  assert.equal(t.isHybrid, true);
  assert.equal(t.logicalCores, logical);
  assert.equal(describeTopology(t), `${t.pCores}P+${t.eCores}E / ${t.logicalCores}T — ${t.model} (test)`);
});

test('hybrid formula generalizes across generic hybrid fixtures', () => {
  for (const [physical, logical] of [[14, 20], [16, 24]]) {
    const t = computeTopology({ physicalCores: physical, logicalCores: logical });
    assert.equal(t.pCores, logical - physical);
    assert.equal(t.eCores, physical - t.pCores);
  }
});

test('non-SMT CPU becomes single pool and non-hybrid fallback', () => {
  const t = computeTopology({ physicalCores: 8, logicalCores: 8, model: 'Generic 8-core' });
  assert.equal(t.pCores, 8);
  assert.equal(t.eCores, 0);
  assert.equal(t.isHybrid, false);
  assert.equal(describeTopology(t).includes('+'), false);
  assert.equal(backgroundWorkerCount(t, 4), Math.min(4, Math.max(1, 8 - 2)));
});

test('backgroundWorkerCount uses E cores and honors caps/disabled', () => {
  const t = computeTopology({ physicalCores: 12, logicalCores: 16 });
  assert.equal(backgroundWorkerCount(t, 4, true), 4);
  assert.equal(backgroundWorkerCount(t, 2, true), 2);
  assert.equal(backgroundWorkerCount(t, 4, false), 0);
  assert.equal(backgroundWorkerCount(t, 0, true), 1);
});

test('detectTopologySync gives a sane topology for this machine', () => {
  const t = detectTopologySync();
  assert.equal(t.logicalCores, os.cpus().length || os.availableParallelism());
  assert.ok(t.pCores >= 1);
  assert.ok(t.eCores >= 0);
  assert.ok(t.pCores + t.eCores === t.physicalCores);
});

test('Windows WMI topology query returns authoritative counts', { skip: process.platform !== 'win32' }, async () => {
  const t = await queryWindowsTopology({ timeoutMs: 8000 });
  assert.ok(t.logicalCores >= 1);
  assert.ok(t.physicalCores >= 1);
  assert.ok(t.physicalCores <= t.logicalCores);
  assert.equal(t.source, 'wmi');
  assert.equal(t.pCores + t.eCores, t.physicalCores);
  assert.equal(t.isHybrid, t.eCores > 0 && t.pCores > 0);
});

test('refineTopologyWithWindows resolves without throwing', { skip: process.platform !== 'win32' }, async () => {
  const t = await refineTopologyWithWindows({ timeoutMs: 8000 });
  assert.ok(t === null || t.logicalCores >= 1);
});
