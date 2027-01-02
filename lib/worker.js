// Worker thread entry for dsh-mt-perf-win11.
// Runs only non-latency, background-friendly work so the Host main thread stays free:
//   - scan-sessions: enumerate large cold session logs under ~/.dsh/sessions
//   - warm-file: read a session log sequentially in bounded chunks to warm the OS page cache
//   - bench: CPU micro-benchmark used by offline diagnostics / self-test

import { parentPort, threadId } from 'node:worker_threads';
import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const SESSION_FILE_RE = /^session\.v\d+\.jsonl(\.zstd)?$/;

async function warmFile({ path, chunkBytes = 4 * 1024 * 1024, pauseMs = 8, maxBytes = Number.POSITIVE_INFINITY }) {
  const started = performance.now();
  const chunk = Math.max(64 * 1024, Math.min(Number(chunkBytes) || 4 * 1024 * 1024, 64 * 1024 * 1024));
  const buf = Buffer.allocUnsafe(chunk);
  const fh = await open(path, 'r');
  let total = 0;
  let chunks = 0;
  try {
    for (;;) {
      if (total >= maxBytes) break;
      const want = Math.min(chunk, maxBytes - total);
      const { bytesRead } = await fh.read(buf, 0, want, total);
      if (bytesRead <= 0) break;
      total += bytesRead;
      chunks += 1;
      // Touch the buffer so V8 does not optimize away the read before our next loop.
      void buf[0];
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  } finally {
    await fh.close().catch(() => {});
  }
  return { bytesRead: total, chunks, ms: Math.round(performance.now() - started), threadId };
}

async function scanSessions({ root, minBytes = 2 * 1024 * 1024, olderThanMs = 10 * 60 * 1000, maxSessions = 50, maxBytes = 1024 * 1024 * 1024, maxCandidates = 600 }) {
  const started = performance.now();
  const now = Date.now();
  const eligible = [];
  let scannedProjects = 0;
  let scannedSessions = 0;
  let projects = [];
  try {
    projects = await readdir(root, { withFileTypes: true });
  } catch (error) {
    return { root, error: `cannot read sessions root: ${error.message}`, selected: [], eligibleCount: 0, scannedProjects: 0, scannedSessions: 0, ms: 0 };
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    scannedProjects += 1;
    const projectDir = join(root, project.name);
    let sessions = [];
    try {
      sessions = await readdir(projectDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      scannedSessions += 1;
      const dir = join(projectDir, session.name);
      let files = [];
      try {
        files = await readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.isFile() || !SESSION_FILE_RE.test(file.name)) continue;
        const path = join(dir, file.name);
        try {
          const info = await stat(path);
          if (info.size < minBytes) continue;
          if (now - info.mtimeMs < olderThanMs) continue; // recent writes are active sessions; leave them alone
          eligible.push({ path, size: info.size, mtimeMs: info.mtimeMs });
        } catch {
          // file vanished between readdir and stat — ignore
        }
      }
    }
  }
  eligible.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const top = eligible.slice(0, maxCandidates);
  const selected = [];
  let totalBytes = 0;
  for (const item of top) {
    if (selected.length >= maxSessions) break;
    if (totalBytes >= maxBytes) break;
    if (item.size > maxBytes - totalBytes && selected.length > 0) continue;
    const take = Math.min(item.size, maxBytes - totalBytes);
    selected.push({ ...item, take });
    totalBytes += take;
  }
  return {
    root,
    selected,
    eligibleCount: eligible.length,
    totalCandidateBytes: eligible.reduce((sum, x) => sum + x.size, 0),
    selectedBytes: totalBytes,
    scannedProjects,
    scannedSessions,
    ms: Math.round(performance.now() - started),
    threadId,
  };
}

function bench({ iterations = 200000, seed = 17 } = {}) {
  const started = performance.now();
  const n = Math.max(1, Math.min(Number(iterations) || 200000, 20000000));
  let acc = seed >>> 0;
  for (let i = 0; i < n; i += 1) {
    acc = (Math.imul(acc ^ (i + 0x9e3779b9), 0x85ebca6b) + 0x7f4a7c15) >>> 0;
    acc ^= acc >>> 13;
    acc = Math.imul(acc, 0xc2b2ae35) >>> 0;
  }
  return { iterations: n, ms: Math.round((performance.now() - started) * 1000) / 1000, hash: acc >>> 0, threadId };
}

const handlers = { 'warm-file': warmFile, 'scan-sessions': scanSessions, bench };

parentPort.on('message', async (message) => {
  const { id, type, payload } = message || {};
  if (typeof type !== 'string' || typeof handlers[type] !== 'function') {
    parentPort.postMessage({ id, ok: false, error: `unknown worker task type: ${String(type)}`, threadId });
    return;
  }
  try {
    const result = await handlers[type](payload || {});
    parentPort.postMessage({ id, ok: true, result, threadId });
  } catch (error) {
    parentPort.postMessage({ id, ok: false, error: error && error.stack ? String(error.stack) : String(error), threadId });
  }
});
