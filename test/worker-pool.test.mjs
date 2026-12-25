import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkerPool } from '../lib/worker-pool.js';

test('worker pool runs tasks in parallel across multiple worker threads', async () => {
  const pool = new WorkerPool({ name: 'test-pool', maxWorkers: 2, idleMs: 500 });
  try {
    const results = await Promise.all([
      pool.run('bench', { iterations: 300000, seed: 1 }),
      pool.run('bench', { iterations: 300000, seed: 2 }),
    ]);
    assert.equal(results.length, 2);
    assert.ok(results[0].ms > 0);
    assert.notEqual(results[0].threadId, results[1].threadId, 'two concurrent jobs should use two worker threads');
    const stats = pool.stats;
    assert.equal(stats.completed, 2);
    assert.equal(stats.failed, 0);
    assert.equal(stats.maxWorkers, 2);
    assert.ok(stats.spawned >= 1);
  } finally {
    pool.shutdown();
  }
});

test('warm-file reads bounded chunks and scan-sessions selects large cold logs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mt-perf-test-'));
  const pool = new WorkerPool({ name: 'test-warm', maxWorkers: 2, idleMs: 500 });
  try {
    const file = join(root, 'warm.bin');
    const payload = Buffer.alloc(1024 * 1024, 7);
    await writeFile(file, payload);
    const warm = await pool.run('warm-file', { path: file, chunkBytes: 256 * 1024, pauseMs: 0, maxBytes: payload.length });
    assert.equal(warm.bytesRead, payload.length);
    assert.equal(warm.chunks, 4);

    const sessionsRoot = join(root, 'sessions');
    const sessionDir = join(sessionsRoot, '--proj--', 'session-abc');
    await mkdir(sessionDir, { recursive: true });
    const log = join(sessionDir, 'session.v4.jsonl.zstd');
    await writeFile(log, Buffer.alloc(4096, 1));
    const old = new Date(Date.now() - 3600 * 1000);
    await utimes(log, old, old);
    const scan = await pool.run('scan-sessions', { root: sessionsRoot, minBytes: 1024, olderThanMs: 60 * 1000, maxSessions: 5, maxBytes: 10 * 1024 * 1024 });
    assert.equal(scan.selected.length, 1);
    assert.equal(scan.selected[0].path, log);
    assert.equal(scan.eligibleCount, 1);
    // A recent log (modified just now) is considered active and must be skipped.
    const activeLog = join(sessionDir, 'session.v5.jsonl.zstd');
    await writeFile(activeLog, Buffer.alloc(4096, 2));
    const scan2 = await pool.run('scan-sessions', { root: sessionsRoot, minBytes: 1024, olderThanMs: 10 * 60 * 1000, maxSessions: 5, maxBytes: 10 * 1024 * 1024 });
    assert.equal(scan2.selected.some((x) => x.path === activeLog), false);
  } finally {
    pool.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test('worker pool rejects after shutdown and survives unknown task errors', async () => {
  const pool = new WorkerPool({ name: 'test-errors', maxWorkers: 1, idleMs: 500 });
  await assert.rejects(() => pool.run('unknown-task', {}), /unknown worker task type/);
  assert.equal(pool.stats.failed, 1);
  const ok = await pool.run('bench', { iterations: 2000 });
  assert.ok(ok.hash >= 0);
  pool.shutdown();
  await assert.rejects(() => pool.run('bench', { iterations: 100 }), /closed/);
});
