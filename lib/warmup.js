// Hybrid-aware background warmup: after a short idle delay, scan ~/.dsh/sessions with a
// worker and read recent large cold session logs in parallel through the worker pool,
// warming the Windows filesystem cache so the next open/session switch is served from RAM.
// Read-only: never opens a session for writing and skips files modified in the last 10 min.

import { homedir } from 'node:os';
import { join } from 'node:path';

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

export function createWarmup({ pool = null, getPool = null, getSettings, logger = null, onUpdate = null, root = join(homedir(), '.dsh', 'sessions') } = {}) {
  let timer = null;
  let generation = 0;
  let status = { ...EMPTY_STATUS };
  let running = false;
  const emit = () => { try { onUpdate && onUpdate(); } catch { /* ignore */ } };
  const activePool = () => (typeof getPool === 'function' ? getPool() : pool);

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
    };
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
      const scan = await p.run('scan-sessions', {
        root,
        minBytes: s.warmupMinBytes,
        olderThanMs: 10 * 60 * 1000,
        maxSessions: s.warmupMaxSessions,
        maxBytes: s.warmupMaxBytes,
        maxCandidates: 300,
      });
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
        const maxBytes = Number(file.take ?? file.size) || s.warmupChunkBytes;
        const currentPool = activePool();
        if (!currentPool) break;
        currentPool.run('warm-file', {
          path: file.path,
          chunkBytes: s.warmupChunkBytes,
          pauseMs: s.warmupPauseMs,
          maxBytes,
        }).then((result) => {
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
  };
}
