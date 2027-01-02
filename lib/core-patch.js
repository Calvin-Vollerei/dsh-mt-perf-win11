// DSH core performance patch injector for dsh-mt-perf-win11.
//
// Injects the already-validated client bundle patches (currently the DSH
// 0.4.1-alpha.2 baseline; 0.4.0-rc.1 archives are no longer accepted) into the installed resources/app.asar:
//   - dsh-api-session-controller: windowed "load and jump" history commit
//   - dsh-client-ui-chat: history markdown viewport gate + lazy fold + flow motion batching
//   - dsh-client-ui-conversation: narrow selectors + settle deferral
//   - dsh-client-ui-renderer: stable subscription closures
//
// Patch is append-only and fail-closed: unknown bundle hashes are refused, the
// original asar is backed up first, the staged file is self-verified (sizes,
// SHA-256 of every target entry and of the complete archive), and only then is
// the live app.asar overwritten in place. A cold restart of DSH is required for
// the new bundles to load.

import nodeFs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Pickle } from './vendor/asar/pickle.js';
import { getFileIntegrityFromBuffer } from './vendor/asar/integrity.js';

// Electron's main process patches `node:fs` so that `resources/app.asar` looks
// like a directory (virtual archive root). This module reads and rewrites the
// raw archive bytes, so it must use Electron's unpatched `original-fs` when it
// exists; under plain Node (tests/CLI) it falls back to the normal fs.
const require = createRequire(import.meta.url);
let fs = nodeFs;
try {
  const rawFs = require('original-fs');
  if (rawFs && typeof rawFs.openSync === 'function' && typeof rawFs.statSync === 'function') {
    fs = rawFs;
  }
} catch { /* plain Node / tests: not running inside Electron */ }

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSET_DIR = path.join(HERE, 'core-bundles');
const BLOCK = 4 * 1024 * 1024;

export const CORE_TARGETS = Object.freeze([
  {
    id: 'dsh-api-session-controller',
    label: '会话控制器 · 窗口化历史跳转',
    asset: 'sessionctrl.client.js',
    parts: ['dsh', 'node_modules', '@deepseek-ai', 'dsh-api-session-controller', 'lib', 'client.js'],
    // DSH 0.4.1-alpha.2 pristine entry (current verified baseline).
    stockSha: 'a2eac76c3e2c61dd94f0bec9904a374128b6ba2f8ba9903ab8f4c7434033abbf',
    finalSha: '3aa9572288ddc9b01d3714ba2e4d39f73d5f80a7c0f391fd6deb191dadfc93f2',
    stockSize: 107886,
    finalSize: 113084,
    // DSH 0.4.0-rc.1 finals (P6 and 1.0.6 live-tail). Recognized as upgradable
    // only when the installed archive still carries the 0.4.0-rc.1 baseline.
    legacyFinals: Object.freeze([
      { sha: '54f6265964c57d7c5483f7ee9f2d37e42b6f466a35772b188617e4e10b3e81e3', size: 112769 }, // DSH 0.4.1-alpha.1 final (previous verified baseline)
      { sha: '0027b292ab606587cea392f66b0d199222f5db40c613a82e9abf54fdd415d721', size: 104131 },
      { sha: '1531701429b390cd00a5efd035960863b4eca23a816c8e428f0fbeb49c3c067e', size: 107360 },
    ]),
  },
  {
    id: 'dsh-client-ui-chat',
    label: '聊天界面 · 历史 Markdown 脱水合 / 懒挂载 / 动效合批',
    asset: 'chat.client.js',
    parts: ['dsh', 'node_modules', '@deepseek-ai', 'dsh-client-ui-chat', 'lib', 'client.js'],
    // DSH 0.4.1-alpha.2 pristine entry (current verified baseline).
    stockSha: 'f4ca515167ae56b0089b8a8e4b16a9b51d25a5343253649e81e98c50045626d8',
    finalSha: 'ebbd854f8ae33346c52ad7e34e679051028b4b3c8adbd3965b57e9e9d3bbc5b9',
    stockSize: 584890,
    finalSize: 589170,
    // DSH 0.4.0-rc.1 finals (P6 and 1.0.6 synchronous gate).
    legacyFinals: Object.freeze([
      { sha: '2403e42f7aaea88fad615392afa0b29f86e8f4c665bb598dc8fd2b20a287eedb', size: 588564 }, // DSH 0.4.1-alpha.1 final (previous verified baseline)
      { sha: '947eca7318c34cfb96041090cda3bcfe44d53c7f4625db4967dfe3c39998a1b7', size: 544071 },
      { sha: '53610b07817cf3c582971d17c9a3c6f4b51c7992b2eff34e0a4b7954c58c74e6', size: 544753 },
    ]),
  },
  {
    id: 'dsh-client-ui-conversation',
    label: '会话界面 · 窄订阅与逐帧结算',
    asset: 'conversation.client.js',
    parts: ['dsh', 'node_modules', '@deepseek-ai', 'dsh-client-ui-conversation', 'lib', 'client.js'],
    // DSH 0.4.1-alpha.2 pristine entry (current verified baseline).
    stockSha: 'b0e964072c3d74fe5da12d16c16084754c9572ec58c033211a0b66994965493e',
    finalSha: '2277fad7c868a1f25580fb94a7899688a54c74054d6e681726b5d81897c0f478',
    stockSize: 766007,
    finalSize: 766860,
    // DSH 0.4.0-rc.1 finals (P6 and 1.0.6 fallback timer).
    legacyFinals: Object.freeze([
      { sha: '5c1bdab42ea60d9566097d59d7eb41bdb34899f4b43ba78f9b497df96980f5ef', size: 742778 }, // DSH 0.4.1-alpha.1 final (previous verified baseline)
      { sha: '8aff67368b26d735e14a39f81b4ce72c9fc1deb65906360263e828a3f98c79b5', size: 737091 },
      { sha: 'f5c4caf3f71e5b319a6c67017b5f8add8e8cfc516f070be697d082f2db431876', size: 737564 },
    ]),
  },
  {
    id: 'dsh-client-ui-renderer',
    label: '渲染调度 · 稳定订阅闭包',
    asset: 'renderer.client.js',
    parts: ['dsh', 'node_modules', '@deepseek-ai', 'dsh-client-ui-renderer', 'lib', 'client.js'],
    // DSH 0.4.1-alpha.2 pristine entry (current verified baseline).
    stockSha: '83e0db00d03461e92a5b1be457deed726a247130e8bb298855bb86864c1ec442',
    finalSha: '9d44951363ec143370753cb41f21fb20f9753bf5a8e657a461240e73d1d662fd',
    stockSize: 66686,
    finalSize: 67141,
    legacyFinals: Object.freeze([
      { sha: 'c85a9bd1f3dd62cc24c37d8500a5ac5b91b9d6ba48153f74d9273f3f854d409d', size: 67091 }, // DSH 0.4.1-alpha.1 final (previous verified baseline)
      { sha: 'dc4d4f5a369177ec51c6238534c180a324313cfb64cd1582680ddf6b80309079', size: 67034 },
    ]),
  },
]);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function hashFile(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(BLOCK);
    let pos = 0;
    const size = fs.fstatSync(fd).size;
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - pos), pos);
      if (n <= 0) break;
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
      pos += n;
    }
    return hash.digest('hex');
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function detectAsarPath() {
  const candidates = [];
  const env = process.env.DSH_MT_PERF_CORE_ASAR;
  if (env) candidates.push(env);
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'app.asar'));
  }
  if (typeof process.execPath === 'string' && process.execPath) {
    candidates.push(path.join(path.dirname(process.execPath), 'resources', 'app.asar'));
  }
  for (const arg of process.argv) {
    const s = String(arg || '');
    const lower = s.toLowerCase();
    const idx = lower.indexOf('app.asar');
    if (idx > 0) {
      const before = s.slice(0, idx);
      candidates.push(path.join(before, 'app.asar'));
    }
  }
  const seen = new Set();
  for (const c of candidates) {
    const abs = path.resolve(c);
    const key = abs.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.statSync(abs).isFile()) return abs;
    } catch { /* try next */ }
  }
  return null;
}

function readAsarHeader(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const head = Buffer.alloc(16);
    const got = fs.readSync(fd, head, 0, 16, 0);
    if (got < 16) throw new Error('app.asar 文件过短或不是有效的 asar 归档');
    if (head.readUInt32LE(0) !== 4) {
      // Standard asar starts with a size pickle whose payload is 4 bytes. Be tolerant but sane.
      // (Chromium pickles use payload size 4 for the header size field.)
    }
    const headerBufLen = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    if (!(headerBufLen > 16) || !(jsonLen > 0) || jsonLen > headerBufLen || 16 + jsonLen > stat.size) {
      throw new Error('app.asar 头信息无效（可能不是标准 asar 归档）');
    }
    const jsonBuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    if (!header || typeof header !== 'object' || !header.files) throw new Error('app.asar 文件树无效');
    return { headerBufLen, jsonLen, header, dataOffset: 8 + headerBufLen, size: stat.size };
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function getEntry(header, parts) {
  let node = header;
  for (const part of parts) {
    if (!node || !node.files) return null;
    node = node.files[part];
    if (!node) return null;
  }
  return node;
}

function getParent(header, parts) {
  let node = header;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!node || !node.files) return null;
    node = node.files[parts[i]];
    if (!node) return null;
  }
  return node && node.files ? node : null;
}

function classifyEntry(entry, target) {
  if (!entry || typeof entry !== 'object' || entry.unpacked || entry.link) return 'unknown';
  const hash = entry.integrity && typeof entry.integrity.hash === 'string' ? entry.integrity.hash.toLowerCase() : '';
  if (hash === target.finalSha && entry.size === target.finalSize) return 'final';
  if (hash === target.stockSha && entry.size === target.stockSize) return 'stock';
  if (Array.isArray(target.legacyFinals) && target.legacyFinals.some((legacy) => legacy.sha === hash && legacy.size === entry.size)) return 'legacy';
  return 'unknown';
}

function readEntryBuffer(asarPath, dataOffset, entry) {
  if (!entry || typeof entry.offset !== 'string') throw new Error('asar 条目缺少 offset');
  const size = Number(entry.size);
  const off = Number(entry.offset);
  if (!Number.isFinite(size) || size < 0 || !Number.isFinite(off) || off < 0) throw new Error('asar 条目 offset/size 无效');
  const fd = fs.openSync(asarPath, 'r');
  try {
    const buf = Buffer.allocUnsafe(size);
    let done = 0;
    while (done < size) {
      const n = fs.readSync(fd, buf, done, size - done, dataOffset + off + done);
      if (n <= 0) throw new Error('读取 asar 条目时提前到达文件末尾');
      done += n;
    }
    return buf;
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function targetStateMap(header) {
  const map = new Map();
  for (const t of CORE_TARGETS) {
    const entry = getEntry(header, t.parts);
    map.set(t.id, { target: t, entry, state: classifyEntry(entry, t) });
  }
  return map;
}

function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function overwriteInPlace(targetPath, sourcePath) {
  const src = fs.openSync(sourcePath, 'r');
  let dst = null;
  try {
    const srcStat = fs.fstatSync(src);
    dst = fs.openSync(targetPath, 'r+');
    fs.ftruncateSync(dst, 0);
    const buf = Buffer.allocUnsafe(BLOCK);
    let pos = 0;
    while (pos < srcStat.size) {
      const want = Math.min(buf.length, srcStat.size - pos);
      const n = fs.readSync(src, buf, 0, want, pos);
      if (n <= 0) throw new Error('写入过程中读取暂存 asar 失败');
      let written = 0;
      while (written < n) {
        written += fs.writeSync(dst, buf, written, n - written, pos + written);
      }
      pos += n;
    }
    fs.fsyncSync(dst);
  } finally {
    try { if (dst !== null) fs.closeSync(dst); } catch { /* ignore */ }
    try { fs.closeSync(src); } catch { /* ignore */ }
  }
}

export class CorePatchError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'CorePatchError';
    this.code = code;
    this.detail = detail || null;
  }
}

export function createCorePatcher(options = {}) {
  const dataDir = options.dataDir || null;
  const explicitAsar = options.asarPath || null;
  const pluginVersion = options.version || '0.0.0';
  const recordPath = dataDir ? path.join(dataDir, 'core-patch.json') : null;
  let cache = null;

  function loadRecord() {
    if (!recordPath) return null;
    try {
      const j = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
      if (!j || typeof j !== 'object') return null;
      return {
        schema: typeof j.schema === 'number' ? j.schema : null,
        appliedAt: j.appliedAt || null,
        restoredAt: j.restoredAt || null,
        pluginVersion: j.pluginVersion || null,
        asarPath: j.asarPath || null,
        fromSha: j.fromSha || null,
        toSha: j.toSha || null,
        fromBytes: typeof j.fromBytes === 'number' ? j.fromBytes : null,
        toBytes: typeof j.toBytes === 'number' ? j.toBytes : null,
        backupPath: j.backupPath || null,
        backupSha256: j.backupSha256 || null,
        patchedTargets: Array.isArray(j.patchedTargets) ? j.patchedTargets : [],
      };
    } catch {
      return null;
    }
  }

  function computeStatus(asarPath) {
    const pathUsed = asarPath || explicitAsar || detectAsarPath();
    const record = loadRecord();
    if (!pathUsed) {
      return { ok: false, state: 'unavailable', supported: false, canApply: false, error: '未找到 DSH 的 resources/app.asar', record };
    }
    let info;
    try {
      info = readAsarHeader(pathUsed);
    } catch (e) {
      return { ok: false, state: 'unavailable', supported: false, canApply: false, asarPath: pathUsed, error: String(e && e.message || e), record };
    }
    const map = targetStateMap(info.header);
    const targets = [];
    let finals = 0;
    let stocks = 0;
    let legacies = 0;
    let unknowns = 0;
    for (const t of CORE_TARGETS) {
      const x = map.get(t.id);
      if (x.state === 'final') finals += 1;
      else if (x.state === 'stock') stocks += 1;
      else if (x.state === 'legacy') legacies += 1;
      else unknowns += 1;
      targets.push({
        id: t.id,
        label: t.label,
        state: x.state,
        currentSha: x.entry && x.entry.integrity && x.entry.integrity.hash ? String(x.entry.integrity.hash).toLowerCase() : null,
        size: x.entry ? x.entry.size : null,
      });
    }
    const supported = unknowns === 0;
    let state;
    if (finals === CORE_TARGETS.length) state = 'injected';
    else if (stocks === CORE_TARGETS.length) state = 'not_injected';
    else if (supported) state = 'partial';
    else state = 'unknown';
    return {
      ok: true,
      state,
      supported,
      canApply: supported && state !== 'injected',
      asarPath: pathUsed,
      asarBytes: info.size,
      targets,
      legacy: legacies,
      record,
      injectedAt: state === 'injected' && record && record.appliedAt ? record.appliedAt : null,
      backupPath: record ? record.backupPath : null,
      detail: supported ? '' : '当前 DSH 核心 bundle 未匹配本插件已验证的兼容清单（可能安装了尚未适配的 DSH 版本，或核心文件被其他补丁修改）；为避免损坏安装，已拒绝注入。',
    };
  }

  function status(force = false) {
    const now = Date.now();
    if (!force && cache && now - cache.at < 3000) return cache.value;
    let value;
    try {
      value = computeStatus(null);
    } catch (e) {
      value = { ok: false, state: 'unavailable', supported: false, canApply: false, error: String(e && e.message || e) };
    }
    cache = { at: now, value };
    return value;
  }

  function loadAssetBuffer(target) {
    const file = path.join(ASSET_DIR, target.asset);
    let buf;
    try { buf = fs.readFileSync(file); } catch (e) { throw new CorePatchError('ASSET_MISSING', `内置补丁资源缺失: ${target.asset}`); }
    if (buf.length !== target.finalSize || sha256(buf) !== target.finalSha) {
      throw new CorePatchError('ASSET_CORRUPT', `内置补丁资源校验失败: ${target.asset}`);
    }
    return buf;
  }

  async function apply(opts = {}) {
    const asarPath = opts.asarPath || explicitAsar || detectAsarPath();
    if (!asarPath) throw new CorePatchError('ASAR_NOT_FOUND', '未找到 DSH 的 resources/app.asar');
    const before = computeStatus(asarPath);
    if (!before.ok) throw new CorePatchError('ASAR_UNREADABLE', before.error || '无法读取 app.asar');
    if (before.state === 'injected') {
      cache = { at: Date.now(), value: before };
      return { ok: true, alreadyInjected: true, message: '核心补丁已注入，无需重复操作。', status: before };
    }
    if (!before.supported) {
      throw new CorePatchError('UNSUPPORTED_VERSION', before.detail, before.targets.map((t) => ({ id: t.id, state: t.state, currentSha: t.currentSha })));
    }
    const orig = readAsarHeader(asarPath);
    const origHeaderJson = JSON.stringify(orig.header);
    const header = JSON.parse(origHeaderJson);
    const map = targetStateMap(header);
    const toPatch = [];
    for (const t of CORE_TARGETS) {
      const x = map.get(t.id);
      if (!x.entry || x.entry.unpacked || x.entry.link || x.entry.offset === undefined) {
        throw new CorePatchError('ENTRY_UNSUPPORTED', `app.asar 条目结构不受支持: ${t.parts.join('/')}`);
      }
      if (x.state === 'stock' || x.state === 'legacy') toPatch.push({ target: t, entry: x.entry, buf: loadAssetBuffer(t) });
      else if (x.state !== 'final') throw new CorePatchError('UNSUPPORTED_VERSION', `无法识别的核心条目哈希: ${t.id}`);
    }
    if (toPatch.length === 0) {
      const now = computeStatus(asarPath);
      cache = { at: Date.now(), value: now };
      return { ok: true, alreadyInjected: true, message: '核心补丁已注入，无需重复操作。', status: now };
    }
    const origSize = orig.size;
    const oldDataOffset = orig.dataOffset;
    const oldDataLen = origSize - oldDataOffset;
    const appendBytes = toPatch.reduce((n, x) => n + x.buf.length, 0);

    // Prevent overlapping clicks.
    if (apply._running) throw new CorePatchError('BUSY', '核心补丁注入正在进行，请稍候。');
    apply._running = true;
    const tmpOut = `${asarPath}.dsh-mt-perf-${process.pid}-${Date.now()}.building`;
    let backupPath = null;
    let originalSha = null;
    try {
      const resDir = path.dirname(asarPath);
      const resFree = (() => { try { const s = fs.statfsSync(resDir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; } })();
      if (resFree < origSize + appendBytes + 32 * 1024 * 1024) {
        throw new CorePatchError('NO_SPACE', `DSH 安装目录可用磁盘空间不足（需要约 ${Math.ceil((origSize + appendBytes) / 1048576) + 32} MB）`);
      }
      let backupDir = dataDir ? path.join(dataDir, 'core-backups') : null;
      if (!backupDir) throw new CorePatchError('NO_DATA_DIR', '插件数据目录不可用，无法创建回滚备份');
      fs.mkdirSync(backupDir, { recursive: true });
      const bFree = (() => { try { const s = fs.statfsSync(backupDir); return Number(s.bavail) * Number(s.bsize); } catch { return Infinity; } })();
      if (bFree < origSize + 16 * 1024 * 1024) {
        throw new CorePatchError('NO_SPACE', `备份目录可用磁盘空间不足（需要约 ${Math.ceil(origSize / 1048576) + 16} MB）`);
      }

      // Append new bundle bytes after the existing data area; untouched entries keep their offsets.
      let appendOffset = oldDataLen;
      const patched = [];
      for (const x of toPatch) {
        const e = x.entry;
        const old = { size: e.size, offset: e.offset, integrity: e.integrity };
        e.size = x.buf.length;
        e.offset = String(appendOffset);
        e.integrity = getFileIntegrityFromBuffer(x.buf);
        patched.push({ target: x.target, old, entry: e });
        appendOffset += x.buf.length;
      }
      const headerPickle = Pickle.createEmpty();
      headerPickle.writeString(JSON.stringify(header));
      const newHeaderBuf = headerPickle.toBuffer();
      const sizePickle = Pickle.createEmpty();
      sizePickle.writeUInt32(newHeaderBuf.length);
      const sizeBuf = sizePickle.toBuffer();
      const expectedSize = 8 + newHeaderBuf.length + oldDataLen + appendBytes;

      // Original hash for the record/backup verification.
      originalSha = hashFile(asarPath);

      const outFd = fs.openSync(tmpOut, 'w');
      const origFd = fs.openSync(asarPath, 'r');
      const outHash = crypto.createHash('sha256');
      try {
        fs.writeSync(outFd, sizeBuf, 0, sizeBuf.length);
        outHash.update(sizeBuf);
        fs.writeSync(outFd, newHeaderBuf, 0, newHeaderBuf.length);
        outHash.update(newHeaderBuf);
        const chunk = Buffer.allocUnsafe(8 * 1024 * 1024);
        let copied = 0;
        while (copied < oldDataLen) {
          const want = Math.min(chunk.length, oldDataLen - copied);
          const n = fs.readSync(origFd, chunk, 0, want, oldDataOffset + copied);
          if (n <= 0) throw new CorePatchError('READ_FAILED', '读取原 app.asar 数据区失败');
          fs.writeSync(outFd, chunk, 0, n);
          outHash.update(n === chunk.length ? chunk : chunk.subarray(0, n));
          copied += n;
        }
        for (const x of toPatch) {
          fs.writeSync(outFd, x.buf, 0, x.buf.length);
          outHash.update(x.buf);
        }
        fs.fsyncSync(outFd);
      } finally {
        try { fs.closeSync(origFd); } catch { /* ignore */ }
        try { fs.closeSync(outFd); } catch { /* ignore */ }
      }
      const expectedSha = outHash.digest('hex');
      const tmpStat = fs.statSync(tmpOut);
      if (tmpStat.size !== expectedSize) throw new CorePatchError('VERIFY_FAILED', `暂存 asar 大小不符（${tmpStat.size} != ${expectedSize}）`);

      // Self verification: parse the staged archive, verify all targets and untouched header shape.
      const staged = readAsarHeader(tmpOut);
      const stagedMap = targetStateMap(staged.header);
      for (const t of CORE_TARGETS) {
        const x = stagedMap.get(t.id);
        const cur = x && x.entry && x.entry.integrity ? String(x.entry.integrity.hash).toLowerCase() : '';
        if (cur !== t.finalSha || x.entry.size !== t.finalSize) {
          throw new CorePatchError('VERIFY_FAILED', `暂存 asar 条目校验失败: ${t.id}`);
        }
        const bytes = readEntryBuffer(tmpOut, staged.dataOffset, x.entry);
        if (sha256(bytes) !== t.finalSha) throw new CorePatchError('VERIFY_FAILED', `暂存 asar 条目内容哈希失败: ${t.id}`);
      }
      const headerCloneA = JSON.parse(origHeaderJson);
      const headerCloneB = JSON.parse(JSON.stringify(staged.header));
      for (const t of CORE_TARGETS) {
        const pa = getParent(headerCloneA, t.parts);
        const pb = getParent(headerCloneB, t.parts);
        const leaf = t.parts[t.parts.length - 1];
        delete pa.files[leaf];
        delete pb.files[leaf];
      }
      if (JSON.stringify(headerCloneA) !== JSON.stringify(headerCloneB)) {
        throw new CorePatchError('VERIFY_FAILED', '除目标条目外，暂存 asar 文件树发生了变化');
      }
      if (hashFile(tmpOut) !== expectedSha) throw new CorePatchError('VERIFY_FAILED', '暂存 asar 整体哈希与写入流不一致');

      // Backup original before touching the live archive.
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
      backupPath = path.join(backupDir, `app.asar.${stamp}.bak`);
      fs.copyFileSync(asarPath, backupPath);
      if (fs.statSync(backupPath).size !== origSize || hashFile(backupPath) !== originalSha) {
        throw new CorePatchError('BACKUP_FAILED', '原 app.asar 备份校验失败，已中止，未修改原包');
      }

      // Replace live app.asar bytes in place (Electron keeps the file mapped/open on Windows).
      try {
        overwriteInPlace(asarPath, tmpOut);
      } catch (e) {
        try { overwriteInPlace(asarPath, backupPath); } catch { /* best effort restore */ }
        throw new CorePatchError('WRITE_FAILED', `写入 app.asar 失败：${e && e.message || e}`);
      }
      const liveSha = hashFile(asarPath);
      if (liveSha !== expectedSha) {
        try { overwriteInPlace(asarPath, backupPath); } catch { /* best effort restore */ }
        throw new CorePatchError('VERIFY_FAILED', '写入后的 app.asar 哈希与暂存不一致，已尝试从备份恢复');
      }

      const record = {
        schema: 1,
        appliedAt: new Date().toISOString(),
        pluginVersion,
        asarPath,
        fromSha: originalSha,
        toSha: expectedSha,
        fromBytes: origSize,
        toBytes: expectedSize,
        backupPath,
        backupSha256: originalSha,
        patchedTargets: patched.map((p) => p.target.id),
        headerBytesBefore: orig.headerBufLen,
        headerBytesAfter: newHeaderBuf.length,
        entries: patched.map((p) => ({ id: p.target.id, old: p.old, new: { size: p.entry.size, offset: p.entry.offset, integrity: p.entry.integrity.hash } })),
      };
      if (recordPath) atomicWriteJson(recordPath, record);
      const after = computeStatus(asarPath);
      cache = { at: Date.now(), value: after };
      return {
        ok: true,
        alreadyInjected: false,
        message: '核心补丁已注入，请完全退出并重启 DSH 后生效。',
        status: after,
        record: { appliedAt: record.appliedAt, backupPath: record.backupPath, fromSha: record.fromSha, toSha: record.toSha, patchedTargets: record.patchedTargets },
      };
    } catch (e) {
      if (e instanceof CorePatchError) throw e;
      throw new CorePatchError('APPLY_FAILED', String(e && e.message || e));
    } finally {
      apply._running = false;
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch { /* ignore */ }
    }
  }

  async function restore() {
    const record = loadRecord();
    if (!record || !record.backupPath) throw new CorePatchError('NO_BACKUP', '没有可用的核心补丁备份记录');
    const asarPath = explicitAsar || record.asarPath || detectAsarPath();
    if (!asarPath) throw new CorePatchError('ASAR_NOT_FOUND', '未找到 DSH 的 resources/app.asar');

    // 1) Validate the backup BEFORE touching the live archive.
    if (!fs.existsSync(record.backupPath)) throw new CorePatchError('NO_BACKUP', '备份文件不存在');
    // Old records (schema without backupSha256) fall back to fromSha: never skip verification.
    const expectedBackupSha = record.backupSha256 || record.fromSha;
    if (!expectedBackupSha) throw new CorePatchError('BACKUP_CORRUPT', '备份记录缺少校验哈希，已拒绝回滚');
    if (record.fromBytes !== null && record.fromBytes !== undefined) {
      let backupSize;
      try { backupSize = fs.statSync(record.backupPath).size; } catch { throw new CorePatchError('NO_BACKUP', '备份文件不存在'); }
      if (backupSize !== record.fromBytes) {
        throw new CorePatchError('BACKUP_CORRUPT', `备份文件大小不符（${backupSize} != ${record.fromBytes}），未修改 app.asar`);
      }
    }
    const backupSha = hashFile(record.backupPath);
    if (backupSha !== expectedBackupSha) {
      throw new CorePatchError('BACKUP_CORRUPT', `备份文件哈希不符（期望 ${expectedBackupSha}，实际 ${backupSha}），未修改 app.asar`);
    }

    // 2) Only restore when the live archive is still exactly what the record produced.
    if (!fs.existsSync(asarPath)) throw new CorePatchError('ASAR_NOT_FOUND', '当前 app.asar 不存在，无法校验当前版本，已拒绝回滚');
    const currentLiveSha = hashFile(asarPath);
    const expectedLiveSha = record.toSha || null;
    if (expectedLiveSha && currentLiveSha !== expectedLiveSha) {
      throw new CorePatchError(
        'STALE_RESTORE',
        `当前 app.asar 已不是记录对应的注入版本（期望 ${expectedLiveSha}，实际 ${currentLiveSha}），可能被手工或其他版本更新过，已拒绝覆盖`,
        { expected: expectedLiveSha, actual: currentLiveSha }
      );
    }

    const expectedRestoreSha = record.fromSha || expectedBackupSha;
    const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
    const preDir = dataDir ? path.join(dataDir, 'core-backups') : path.dirname(record.backupPath);
    fs.mkdirSync(preDir, { recursive: true });
    const prePath = path.join(preDir, `app.asar.${stamp()}.pre-restore.bak`);
    try {
      fs.copyFileSync(asarPath, prePath);
      if (fs.statSync(prePath).size !== fs.statSync(asarPath).size || hashFile(prePath) !== currentLiveSha) {
        throw new Error('pre-restore 副本校验失败');
      }
    } catch (e) {
      try { if (fs.existsSync(prePath)) fs.unlinkSync(prePath); } catch { /* ignore */ }
      throw new CorePatchError('BACKUP_FAILED', `无法保存当前 app.asar 的 pre-restore 副本：${e && e.message || e}，未修改 app.asar`);
    }

    // 3) Write and verify; on any failure try to put the pre-restore live copy back.
    try {
      overwriteInPlace(asarPath, record.backupPath);
    } catch (e) {
      let rolledBack = false;
      try { overwriteInPlace(asarPath, prePath); rolledBack = hashFile(asarPath) === currentLiveSha; } catch { /* best effort */ }
      throw new CorePatchError(
        'WRITE_FAILED',
        `写入 app.asar 失败：${e && e.message || e}；${rolledBack ? '已用 pre-restore 副本恢复原 live' : '尝试用 pre-restore 副本恢复失败，副本位于 ' + prePath}`,
        { preRestoreBackup: prePath, rolledBack }
      );
    }
    const liveSha = hashFile(asarPath);
    if (liveSha !== expectedRestoreSha) {
      let rolledBack = false;
      try {
        overwriteInPlace(asarPath, prePath);
        rolledBack = hashFile(asarPath) === currentLiveSha;
      } catch { /* best effort */ }
      throw new CorePatchError(
        'VERIFY_FAILED',
        `恢复后的 app.asar 哈希（${liveSha}）与记录不符（期望 ${expectedRestoreSha}）；${rolledBack ? '已用 pre-restore 副本恢复原 live' : '尝试用 pre-restore 副本恢复失败，副本位于 ' + prePath}`,
        { expected: expectedRestoreSha, actual: liveSha, preRestoreBackup: prePath, rolledBack }
      );
    }

    // 4) Best-effort: persist restoredAt without dropping any existing record fields.
    // A failure here must not roll back an already verified live archive.
    let warning = null;
    if (recordPath) {
      try {
        const raw = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
        raw.restoredAt = new Date().toISOString();
        atomicWriteJson(recordPath, raw);
      } catch (e) {
        warning = `回滚成功，但写入记录 restoredAt 失败：${e && e.message || e}`;
      }
    }

    const after = computeStatus(asarPath);
    cache = { at: Date.now(), value: after };
    const result = { ok: true, restored: true, message: '核心补丁已还原为注入前版本，请完全退出并重启 DSH 后生效。', status: after };
    if (warning) result.warning = warning;
    return result;
  }

  return { status, apply, restore, detectAsarPath, _computeStatus: computeStatus, _paths: { assetDir: ASSET_DIR, recordPath } };
}

export default { createCorePatcher, CORE_TARGETS, CorePatchError };
