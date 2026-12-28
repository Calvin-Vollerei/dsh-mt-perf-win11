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

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function makeRestoreFixture(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mt-perf-restore-'));
  const asarPath = path.join(dir, 'app.asar');
  const dataDir = path.join(dir, 'data');
  const backupPath = options.backupPath || path.join(dir, 'backup.asar');
  const liveBuf = options.liveBuf || Buffer.alloc(128, 0x42);
  const backupBuf = options.backupBuf || Buffer.alloc(64, 0x41);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(asarPath, liveBuf);
  fs.writeFileSync(backupPath, backupBuf);
  const record = {
    schema: 1,
    appliedAt: '2026-12-28T00:00:00.000Z',
    pluginVersion: '1.0.0',
    asarPath,
    fromSha: sha256(backupBuf),
    toSha: sha256(liveBuf),
    fromBytes: backupBuf.length,
    toBytes: liveBuf.length,
    backupPath,
    backupSha256: sha256(backupBuf),
    patchedTargets: ['dsh-api-session-controller'],
    ...(options.record || {}),
  };
  for (const [k, v] of Object.entries(record)) if (v === undefined) delete record[k];
  const recordPath = path.join(dataDir, 'core-patch.json');
  fs.writeFileSync(recordPath, JSON.stringify(record, null, 2), 'utf8');
  const patcher = createCorePatcher({ asarPath, dataDir });
  return {
    dir, asarPath, dataDir, backupPath, recordPath, record, liveBuf, backupBuf, patcher,
    preRestoreFiles() {
      const d = path.join(dataDir, 'core-backups');
      return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.pre-restore.bak')) : [];
    },
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test('loadRecord preserves schema, backupSha256, fromBytes, toBytes and restoredAt', () => {
  const fx = makeRestoreFixture({ record: { restoredAt: '2026-12-27T12:00:00.000Z' } });
  try {
    const st = fx.patcher.status(true);
    assert.equal(st.record.schema, 1);
    assert.equal(st.record.backupSha256, sha256(fx.backupBuf));
    assert.equal(st.record.fromBytes, fx.backupBuf.length);
    assert.equal(st.record.toBytes, fx.liveBuf.length);
    assert.equal(st.record.restoredAt, '2026-12-27T12:00:00.000Z');
  } finally {
    fx.cleanup();
  }
});

test('restore rejects a corrupted backup before touching live', async () => {
  const fx = makeRestoreFixture();
  try {
    const bad = Buffer.from(fx.backupBuf);
    bad[0] ^= 0xff;
    fs.writeFileSync(fx.backupPath, bad);
    await assert.rejects(() => fx.patcher.restore(), (e) => e instanceof CorePatchError && e.code === 'BACKUP_CORRUPT');
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.liveBuf, 'live must stay untouched');
    assert.deepEqual(fs.readFileSync(fx.backupPath), bad, 'corrupt backup must stay untouched');
    const raw = JSON.parse(fs.readFileSync(fx.recordPath, 'utf8'));
    assert.equal(raw.restoredAt, undefined);
    assert.equal(fx.preRestoreFiles().length, 0);
  } finally {
    fx.cleanup();
  }
});

test('restore rejects a truncated backup (size mismatch) before touching live', async () => {
  const fx = makeRestoreFixture();
  try {
    fs.writeFileSync(fx.backupPath, fx.backupBuf.subarray(0, fx.backupBuf.length - 1));
    await assert.rejects(() => fx.patcher.restore(), (e) => e instanceof CorePatchError && e.code === 'BACKUP_CORRUPT');
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.liveBuf);
  } finally {
    fx.cleanup();
  }
});

test('restore returns NO_BACKUP when the backup file is missing or live is missing', async () => {
  const fx = makeRestoreFixture();
  try {
    fs.unlinkSync(fx.backupPath);
    await assert.rejects(() => fx.patcher.restore(), (e) => e instanceof CorePatchError && e.code === 'NO_BACKUP');
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.liveBuf);
  } finally {
    fx.cleanup();
  }
  const fx2 = makeRestoreFixture();
  try {
    fs.unlinkSync(fx2.asarPath);
    await assert.rejects(() => fx2.patcher.restore(), (e) => e instanceof CorePatchError && e.code === 'ASAR_NOT_FOUND');
    assert.equal(fs.existsSync(fx2.asarPath), false);
  } finally {
    fx2.cleanup();
  }
});

test('restore accepts legacy records without backupSha256 but still verifies against fromSha', async () => {
  const fx = makeRestoreFixture({ record: { backupSha256: undefined } });
  try {
    const res = await fx.patcher.restore();
    assert.equal(res.ok, true);
    assert.equal(res.restored, true);
    assert.match(res.message, /请完全退出并重启 DSH/);
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.backupBuf);
    const raw = JSON.parse(fs.readFileSync(fx.recordPath, 'utf8'));
    assert.equal(typeof raw.restoredAt, 'string');
    assert.equal(raw.backupSha256, undefined, 'does not invent fields in old record');
    assert.equal(raw.asarPath, fx.asarPath, 'existing fields preserved');
  } finally {
    fx.cleanup();
  }
  const bad = makeRestoreFixture({ record: { backupSha256: undefined } });
  try {
    const corrupt = Buffer.from(bad.backupBuf);
    corrupt[corrupt.length - 1] ^= 0x01;
    fs.writeFileSync(bad.backupPath, corrupt);
    await assert.rejects(() => bad.patcher.restore(), (e) => e instanceof CorePatchError && e.code === 'BACKUP_CORRUPT');
    assert.deepEqual(fs.readFileSync(bad.asarPath), bad.liveBuf);
  } finally {
    bad.cleanup();
  }
});

test('restore refuses STALE_RESTORE when live no longer matches record.toSha', async () => {
  const fx = makeRestoreFixture();
  try {
    const newer = Buffer.alloc(96, 0x5a);
    fs.writeFileSync(fx.asarPath, newer);
    await assert.rejects(
      () => fx.patcher.restore(),
      (e) => e instanceof CorePatchError && e.code === 'STALE_RESTORE'
        && e.detail && e.detail.expected === fx.record.toSha && e.detail.actual === sha256(newer)
        && /STALE|注入版本|不是记录/.test(e.message)
    );
    assert.deepEqual(fs.readFileSync(fx.asarPath), newer, 'newer live must not be overwritten');
    assert.equal(fx.preRestoreFiles().length, 0);
  } finally {
    fx.cleanup();
  }
});

test('restore succeeds, creates a pre-restore copy and persists restoredAt without dropping fields', async () => {
  const fx = makeRestoreFixture();
  try {
    const res = await fx.patcher.restore();
    assert.equal(res.ok, true);
    assert.equal(res.restored, true);
    assert.match(res.message, /请完全退出并重启 DSH/);
    assert.ok(res.status && typeof res.status === 'object');
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.backupBuf);

    const pre = fx.preRestoreFiles();
    assert.equal(pre.length, 1);
    assert.deepEqual(fs.readFileSync(path.join(fx.dataDir, 'core-backups', pre[0])), fx.liveBuf);

    const raw = JSON.parse(fs.readFileSync(fx.recordPath, 'utf8'));
    assert.equal(typeof raw.restoredAt, 'string');
    assert.ok(!Number.isNaN(Date.parse(raw.restoredAt)));
    assert.equal(raw.schema, 1);
    assert.equal(raw.backupSha256, fx.record.backupSha256);
    assert.equal(raw.fromBytes, fx.record.fromBytes);
    assert.equal(raw.toBytes, fx.record.toBytes);
    assert.equal(raw.appliedAt, fx.record.appliedAt);
    assert.deepEqual(raw.patchedTargets, fx.record.patchedTargets);
  } finally {
    fx.cleanup();
  }
});

test('restore rolls live back to pre-restore copy and reports VERIFY_FAILED on post-write hash mismatch', async () => {
  const fx = makeRestoreFixture({ record: { fromSha: sha256(Buffer.from('not-the-backup')) } });
  try {
    await assert.rejects(
      () => fx.patcher.restore(),
      (e) => e instanceof CorePatchError && e.code === 'VERIFY_FAILED'
        && e.detail && e.detail.rolledBack === true && /pre-restore/.test(e.message)
    );
    assert.deepEqual(fs.readFileSync(fx.asarPath), fx.liveBuf, 'live restored to pre-restore bytes');
    const pre = fx.preRestoreFiles();
    assert.equal(pre.length, 1);
    const raw = JSON.parse(fs.readFileSync(fx.recordPath, 'utf8'));
    assert.equal(raw.restoredAt, undefined);
  } finally {
    fx.cleanup();
  }
});
