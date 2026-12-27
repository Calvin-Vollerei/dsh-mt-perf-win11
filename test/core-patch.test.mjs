import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createCorePatcher, CORE_TARGETS, CorePatchError } from '../lib/core-patch.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSET_DIR = path.join(HERE, '..', 'lib', 'core-bundles');

test('core patch assets exist and match their pinned SHA-256/size', () => {
  assert.equal(CORE_TARGETS.length, 4);
  for (const t of CORE_TARGETS) {
    const buf = fs.readFileSync(path.join(ASSET_DIR, t.asset));
    assert.equal(buf.length, t.finalSize, t.id + ' size');
    assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), t.finalSha, t.id + ' sha');
    assert.notEqual(t.stockSha, t.finalSha, t.id + ' stock/final differs');
  }
});

test('core patcher reports unavailable for a missing app.asar and refuses apply', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mt-perf-core-'));
  try {
    const p = createCorePatcher({ asarPath: path.join(dir, 'missing.asar'), dataDir: path.join(dir, 'data') });
    const st = p.status(true);
    assert.equal(st.ok, false);
    assert.equal(st.state, 'unavailable');
    assert.equal(st.canApply, false);
    await assert.rejects(() => p.apply(), (e) => e instanceof CorePatchError && (e.code === 'ASAR_UNREADABLE' || e.code === 'ASAR_NOT_FOUND'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('core patcher reports unavailable for a corrupt archive and never writes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mt-perf-core-'));
  try {
    const bad = path.join(dir, 'bad.asar');
    const original = Buffer.alloc(64, 0x41);
    fs.writeFileSync(bad, original);
    const p = createCorePatcher({ asarPath: bad, dataDir: path.join(dir, 'data') });
    const st = p.status(true);
    assert.equal(st.ok, false);
    assert.equal(st.state, 'unavailable');
    assert.match(st.error, /asar|头信息|文件/);
    await assert.rejects(() => p.apply(), (e) => e instanceof CorePatchError);
    assert.deepEqual(fs.readFileSync(bad), original);
    assert.equal(fs.existsSync(path.join(dir, 'data', 'core-backups')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restore refuses when no backup record exists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mt-perf-core-'));
  try {
    const p = createCorePatcher({ asarPath: path.join(dir, 'missing.asar'), dataDir: path.join(dir, 'data') });
    await assert.rejects(() => p.restore(), (e) => e instanceof CorePatchError && e.code === 'NO_BACKUP');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
