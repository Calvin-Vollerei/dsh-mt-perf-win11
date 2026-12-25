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

test('12th-gen hybrid formula: 12 physical / 16 logical => 4 P + 8 E', () => {
  const t = computeTopology({ model: '12th Gen Intel(R) Core(TM) i5-12500H', physicalCores: 12, logicalCores: 16, source: 'test' });
  assert.equal(t.pCores, 4);
  assert.equal(t.eCores, 8);
  assert.equal(t.isHybrid, true);
  assert.equal(t.logicalCores, 16);
  assert.match(describeTopology(t), /4P\+8E \/ 16T/);
});

test('hybrid formula generalizes to 14C/20T and 24T topologies', () => {
  assert.deepEqual(
    [(t) => t.pCores, (t) => t.eCores].map((f) => f(computeTopology({ physicalCores: 14, logicalCores: 20 }))),
    [6, 8],
  );
  const k = computeTopology({ physicalCores: 16, logicalCores: 24 });
  assert.equal(k.pCores, 8);
  assert.equal(k.eCores, 8);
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
  // On this machine: i5-12500H, 12 physical / 16 logical => 4P + 8E.
  if (/i5-12500H/i.test(t.model)) {
    assert.equal(t.physicalCores, 12);
    assert.equal(t.logicalCores, 16);
    assert.equal(t.pCores, 4);
    assert.equal(t.eCores, 8);
  }
});

test('refineTopologyWithWindows resolves without throwing', { skip: process.platform !== 'win32' }, async () => {
  const t = await refineTopologyWithWindows({ timeoutMs: 8000 });
  assert.ok(t === null || t.logicalCores >= 1);
});
