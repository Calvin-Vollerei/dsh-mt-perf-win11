// Hybrid-aware background warmup: after a short idle delay, scan ~/.dsh/sessions with a
// worker and read recent large cold session logs in parallel through the worker pool,
// warming the Windows filesystem cache so the next open/session switch is served from RAM.
// Read-only: never opens a session for writing and skips files modified in the last 10 min.
// Dynamic warmup: a clicked session is warmed immediately in a low-priority worker task,
// even if it is recent or was not selected by the background scan. Background work yields
// to UI activity through the waitForUiIdle callback supplied by the Host.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { readdir, stat } from 'node:fs/promises';

const SESSION_FILE_RE = /^session\.v\d+\.jsonl(\.zstd)?$/;

const EMPTY_STATUS = Object.freeze({
  phase: 'idle',
  enabled: false,
  filesSelected: 0,
  filesDone: 0,
  filesFailed: 0,
  totalBytes: 0,
  warmedBytes: 0,
  elapsedMs: 0,
  error: '',
  lastRunAt: 0,
  lastMs: 0,
  lastError: '',
});

export function createWarmup({ pool = null, getPool = null, getSettings, logger = null, onUpdate = null, root = join(homedir(), '.dsh', 'sessions'), waitForUiIdle = null } = {}) {
  let timer = null;
  let generation = 0;
  let status = { ...EMPTY_STATUS };
  let running = false;
  let dynamic = { sessionId: '', phase: 'idle', bytes: 0, totalBytes: 0, error: '', startedAt: 0, finishedAt: 0, count: 0 };
  const warmedSessions = new Map();
  const emit = () => { try { onUpdate && onUpdate(); } catch { /* ignore */ } };
  const activePool = () => (typeof getPool === 'function' ? getPool() : pool);
  const waitUi = async () => {
    if (typeof waitForUiIdle !== 'function') return;
    try { await waitForUiIdle(); } catch { /* ignore */ }
  };

  function clearTimer() {
    if (timer) { clearTimeout(timer); timer = null; }
  }

  function stop(nextPhase = 'idle') {
    generation += 1;
    clearTimer();
    running = false;
    status = { ...status, phase: nextPhase, error: '' };
    emit();
  }

  function statusSnapshot() {
    const s = getSettings ? getSettings() : null;
    const p = activePool();
    return {
      ...status,
      enabled: !!(s && s.warmupEnabled && p),
      liveWorkers: p ? p.stats.liveWorkers : 0,
      dynamic: { ...dynamic },
      warmedSessions: warmedSessions.size,
    };
  }

  async function findSessionFiles(sessionId) {
    const id = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!id) return [];
    let projects = [];
    try { projects = await readdir(root, { withFileTypes: true }); } catch { return []; }
    const found = [];
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const dir = join(root, project.name, id);
      let files = [];
      try { files = await readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const file of files) {
        if (!file.isFile() || !SESSION_FILE_RE.test(file.name)) continue;
        const path = join(dir, file.name);
        try {
          const info = await stat(path);
          found.push({ path, size: info.size, mtimeMs: info.mtimeMs });
        } catch { /* file vanished */ }
      }
    }
    found.sort((a, b) => b.size - a.size || b.mtimeMs - a.mtimeMs);
    return found;
  }

  async function warmSession(sessionId, options = {}) {
    const id = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!id) return { ok: false, error: 'sessionId is required' };
    const p = activePool();
    if (!p) return { ok: false, error: 'worker pool unavailable' };
    const s = getSettings ? getSettings() : null;
    if (!s || !s.warmupEnabled) return { ok: false, error: 'warmup disabled' };
    const cooldownMs = Number.isFinite(options.cooldownMs) ? options.cooldownMs : 10 * 60 * 1000;
    const last = warmedSessions.get(id);
    if (last !== undefined && Date.now() - last < cooldownMs) {
      return { ok: true, skipped: true, reason: 'recently-warmed', sessionId: id, lastWarmedAt: last };
    }
    if (dynamic.phase === 'warming' && dynamic.sessionId === id) {
      return { ok: true, skipped: true, reason: 'already-warming', sessionId: id };
    }
    const files = await findSessionFiles(id);
    if (files.length === 0) return { ok: false, error: 'session log not found', sessionId: id };
    const file = files[0];
    const maxBytes = Math.max(0, Math.min(file.size, Number(s.warmupMaxBytes) || file.size));
    if (maxBytes <= 0) return { ok: false, error: 'session log is empty', sessionId: id };
    const chunkBytes = Math.max(64 * 1024, Math.min(Number(s.warmupChunkBytes) || 4 * 1024 * 1024, 2 * 1024 * 1024));
    const pauseMs = Math.max(2, Math.min(Number(s.warmupPauseMs) || 8, 8));
    dynamic = {
      ...dynamic,
      sessionId: id,
      phase: 'warming',
      bytes: 0,
      totalBytes: maxBytes,
      error: '',
      startedAt: Date.now(),
      finishedAt: 0,
      count: dynamic.count + 1,
    };
    emit();
    p.run('warm-file', { path: file.path, chunkBytes, pauseMs, maxBytes }, { priority: 1 }).then((result) => {
      dynamic = { ...dynamic, phase: 'done', bytes: Number(result?.bytesRead) || 0, finishedAt: Date.now() };
      warmedSessions.set(id, Date.now());
      emit();
    }, (error) => {
      dynamic = { ...dynamic, phase: 'error', error: String(error?.message || error), finishedAt: Date.now() };
      emit();
    });
    return { ok: true, started: true, sessionId: id, path: file.path, size: file.size, maxBytes, chunkBytes, pauseMs };
  }

  async function runScan(gen) {
    if (gen !== generation) return;
    const s = getSettings();
    const startedAt = Date.now();
    status = {
      ...EMPTY_STATUS,
      phase: 'scanning',
      enabled: true,
      lastRunAt: startedAt,
      elapsedMs: 0,
    };
    emit();
    try {
      const p = activePool();
      if (!p) return;
      await waitUi();
      const scan = await p.run('scan-sessions', {
        root,
        minBytes: s.warmupMinBytes,
        olderThanMs: 10 * 60 * 1000,
        maxSessions: s.warmupMaxSessions,
        maxBytes: s.warmupMaxBytes,
        maxCandidates: 600,
      }, { priority: 5 });
      if (gen !== generation) return;
      const files = Array.isArray(scan.selected) ? scan.selected : [];
      status = {
        ...status,
        phase: 'warming',
        filesSelected: files.length,
        filesDone: 0,
        filesFailed: 0,
        totalBytes: files.reduce((sum, f) => sum + (Number(f.take ?? f.size) || 0), 0),
        warmedBytes: 0,
        eligibleCount: scan.eligibleCount ?? 0,
        scannedSessions: scan.scannedSessions ?? 0,
      };
      emit();
      if (files.length === 0) {
        status = { ...status, phase: 'done', lastMs: Date.now() - startedAt, elapsedMs: Date.now() - startedAt };
        running = false;
        emit();
        return;
      }
      let remaining = files.length;
      let firstError = '';
      for (const file of files) {
        await waitUi();
        const maxBytes = Number(file.take ?? file.size) || s.warmupChunkBytes;
        const currentPool = activePool();
        if (!currentPool) break;
        currentPool.run('warm-file', {
          path: file.path,
          chunkBytes: s.warmupChunkBytes,
          pauseMs: s.warmupPauseMs,
          maxBytes,
        }, { priority: 10 }).then((result) => {
          if (gen !== generation) return;
          status = {
            ...status,
            filesDone: status.filesDone + 1,
            warmedBytes: status.warmedBytes + (Number(result?.bytesRead) || 0),
            elapsedMs: Date.now() - startedAt,
          };
          remaining -= 1;
          if (remaining === 0) finish(gen, startedAt, firstError);
          else emit();
        }, (error) => {
          if (gen !== generation) return;
          firstError = firstError || String(error?.message || error);
          status = {
            ...status,
            filesDone: status.filesDone + 1,
            filesFailed: status.filesFailed + 1,
            elapsedMs: Date.now() - startedAt,
          };
          remaining -= 1;
          if (remaining === 0) finish(gen, startedAt, firstError);
          else emit();
        });
      }
    } catch (error) {
      if (gen !== generation) return;
      status = { ...status, phase: 'error', error: String(error?.message || error), elapsedMs: Date.now() - startedAt };
      running = false;
      if (logger?.warn) logger.warn(`dsh-mt-perf-win11 warmup: ${status.error}`);
      emit();
    }
  }

  function finish(gen, startedAt, firstError) {
    if (gen !== generation) return;
    const failedAll = status.filesFailed >= status.filesSelected && status.filesSelected > 0;
    status = {
      ...status,
      phase: failedAll ? 'error' : 'done',
      lastMs: Date.now() - startedAt,
      elapsedMs: Date.now() - startedAt,
      lastError: firstError || '',
      error: failedAll ? (firstError || 'all warm-file tasks failed') : '',
    };
    running = false;
    emit();
  }

  function schedule() {
    clearTimer();
    const s = getSettings ? getSettings() : null;
    if (!activePool() || !s || !s.warmupEnabled) {
      stop('disabled');
      return;
    }
    const gen = generation;
    status = { ...status, phase: 'scheduled', enabled: true, error: '' };
    timer = setTimeout(() => {
      timer = null;
      if (gen !== generation) return;
      running = true;
      runScan(gen);
    }, Math.max(0, Number(s.warmupDelayMs) || 0));
    timer.unref?.();
    emit();
  }

  function restart() {
    // Called when settings/pool changes; invalidates in-flight accounting without terminating
    // tasks already running (worker pool keeps its own queue and will drain harmlessly).
    const prevPhase = status.phase;
    generation += 1;
    clearTimer();
    running = false;
    status = { ...EMPTY_STATUS, phase: 'idle', lastRunAt: status.lastRunAt, lastMs: status.lastMs, lastError: status.lastError };
    const s = getSettings ? getSettings() : null;
    if (!activePool() || !s || !s.warmupEnabled) {
      stop('disabled');
      return;
    }
    if (prevPhase === 'scanning' || prevPhase === 'warming') {
      // do not auto-restart heavy warmup on every settings tweak; wait for explicit schedule/trigger
      status = { ...status, phase: 'idle' };
      emit();
      return;
    }
    schedule();
  }

  function trigger() {
    if (!activePool()) return false;
    const s = getSettings ? getSettings() : null;
    if (!s || !s.warmupEnabled) return false;
    generation += 1;
    clearTimer();
    running = true;
    runScan(generation);
    return true;
  }

  return {
    schedule,
    restart,
    trigger,
    stop: () => stop('disabled'),
    status: statusSnapshot,
    isRunning: () => running,
    warmSession,
    findSessionFiles,
    isWarmed: (sessionId) => warmedSessions.has(sessionId),
  };
}
