// dsh-mt-perf-win11 — Host plugin entry.
//
// Targets the measured DSH Host stall on large live sessions:
//   ctx.sessionQuery.readEvent() → SessionCorpus.load() → snapshotLive()
//   → structuredClone(header) + session.snapshotEvents().map(event => structuredClone(event))
// Reading ONE event therefore deep-clones the ENTIRE session on the Node main thread
// (measured 0.5–2.26 s on 20k-event / 100 MB sessions). This plugin wraps readEvent with
// a bounded live-session fast path that only clones the requested window.
//
// In addition it builds a small topology-aware worker pool to scan and warm large
// cold session logs off the main thread, and exposes a settings page for toggles
// and live measurements.

import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  detectTopologySync,
  refineTopologyWithWindows,
  backgroundWorkerCount,
  describeTopology,
} from './lib/topology.js';
import {
  DATA_DIR,
  STATUS_FILE,
  loadSettings,
  updateUserSettings,
} from './lib/settings.js';
import { READ_META, tryReadLiveEvent } from './lib/fast-read.js';
import { WorkerPool } from './lib/worker-pool.js';
import { createWarmup } from './lib/warmup.js';
import { createCorePatcher } from './lib/core-patch.js';

export const name = 'dsh-mt-perf-win11';
export const inject = ['sessionQuery', 'sessions'];
const VERSION = '1.0.8';
const INSTALLED = Symbol.for('dsh-mt-perf-win11/installed');
const API_KEY = Symbol.for('dsh-mt-perf-win11.api');
const CORE_INTENT_HEADER = 'x-dsh-mt-perf-core-intent';

function makeLogger(ctx) {
  try {
    if (typeof ctx.logger === 'function') return ctx.logger('dsh-mt-perf-win11');
    if (ctx.logger && typeof ctx.logger.info === 'function') return ctx.logger;
  } catch { /* ignore */ }
  return {
    info: (...args) => { try { console.log('[dsh-mt-perf-win11]', ...args); } catch { /* ignore */ } },
    warn: (...args) => { try { console.warn('[dsh-mt-perf-win11]', ...args); } catch { /* ignore */ } },
  };
}

export function apply(ctx, rowConfig = {}) {
  const logger = makeLogger(ctx);
  const target = ctx.get('sessionQuery');
  const sessions = ctx.get('sessions');
  if (!target || !sessions) {
    logger.warn('sessionQuery or sessions service unavailable; plugin disabled');
    return;
  }
  if (target[INSTALLED] === true) return;

  let settings = loadSettings(rowConfig);
  const corePatcher = createCorePatcher({ dataDir: DATA_DIR, version: VERSION });
  const startedAt = Date.now();
  const state = {
    topology: detectTopologySync(),
    topologyRefined: false,
    topologyError: '',
    clientReport: null,
    clientReportCount: 0,
    reloadClientRequested: false,
    clientCommand: null,
  };
  const fastStats = {
    calls: 0,
    fastCalls: 0,
    fallbackCalls: 0,
    notFoundErrors: 0,
    errors: 0,
    totalFastMs: 0,
    maxFastMs: 0,
    lastFastMs: 0,
    eventsCopied: 0,
    eventsSkipped: 0,
    lastAt: null,
    recentMs: [],
  };
  let pool = null;
  let installedWrapper = null;
  let originalReadEvent = null;
  let flushTimer = null;
  let statusInterval = null;
  let disposeEffect = null;
let routesRegistered = 0;
// One-shot ticket handed only to the same-origin settings page via GET status.
// apply/restore are not exposed on the public plugin API and require this header.
let coreIntentToken = randomBytes(24).toString('hex');
let uiBusyUntil = 0;

  const desiredWorkers = () => backgroundWorkerCount(state.topology, settings.maxBackgroundWorkers, settings.workers);

  function ensurePool() {
    if (!settings.workers) {
      if (pool) {
        try { pool.shutdown(); } catch { /* ignore */ }
        pool = null;
      }
      return null;
    }
    const max = desiredWorkers();
    if (!pool) {
      pool = new WorkerPool({
        name: 'dsh-mt-perf-bg',
        maxWorkers: max,
        idleMs: settings.workerIdleMs,
        logger,
      });
    } else {
      pool.setMaxWorkers(max);
    }
    return pool;
  }

  const warmup = createWarmup({
    getPool: () => pool,
    getSettings: () => settings,
    logger,
    onUpdate: () => scheduleFlush(120),
    root: join(os.homedir(), '.dsh', 'sessions'),
    waitForUiIdle: async () => {
      const remaining = uiBusyUntil - Date.now();
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(remaining, 2000)));
    },
  });

  // ---------------------------------------------------------------------------
  // readEvent fast path
  // ---------------------------------------------------------------------------
  function recordFast(elapsedMs, result) {
    const meta = result && typeof result === 'object' ? result[READ_META] : undefined;
    const windowEvents = meta?.windowEvents ?? (Array.isArray(result?.events) ? result.events.length : 0);
    const totalEvents = meta?.totalEvents ?? windowEvents;
    fastStats.fastCalls += 1;
    fastStats.lastFastMs = elapsedMs;
    fastStats.totalFastMs += elapsedMs;
    if (elapsedMs > fastStats.maxFastMs) fastStats.maxFastMs = elapsedMs;
    fastStats.eventsCopied += windowEvents;
    fastStats.eventsSkipped += Math.max(0, totalEvents - windowEvents);
    fastStats.lastAt = Date.now();
    fastStats.recentMs.push(Math.round(elapsedMs * 1000) / 1000);
    if (fastStats.recentMs.length > 40) fastStats.recentMs.shift();
  }

  function installFastRead() {
    originalReadEvent = typeof target.readEvent === 'function' ? target.readEvent : null;
    if (typeof originalReadEvent !== 'function') {
      logger.warn('ctx.sessionQuery.readEvent is not a function; fast path not installed');
      return;
    }
    installedWrapper = async function readEventMtFast(request, signal) {
      fastStats.calls += 1;
      if (!settings.fastReadEvent) {
        fastStats.fallbackCalls += 1;
        return originalReadEvent.apply(target, [request, signal]);
      }
      const started = performance.now();
      let result;
      try {
        result = tryReadLiveEvent({
          sessions,
          request,
          signal,
          maxWindow: settings.readWindowMax,
        });
      } catch (error) {
        if (error && error.code === 'SESSION_QUERY_EVENT_NOT_FOUND') {
          fastStats.notFoundErrors += 1;
          throw error;
        }
        if (error && (error.name === 'AbortError' || signal?.aborted)) throw error;
        // Unexpected shape from a live object: preserve engine behavior through the original path.
        fastStats.errors += 1;
        fastStats.fallbackCalls += 1;
        return originalReadEvent.apply(target, [request, signal]);
      }
      if (result === null) {
        fastStats.fallbackCalls += 1;
        return originalReadEvent.apply(target, [request, signal]);
      }
      recordFast(performance.now() - started, result);
      scheduleFlush(200);
      return result;
    };
    target.readEvent = installedWrapper;
    target[INSTALLED] = true;
  }

  async function benchmarkRead(sessionId, seq, opts = {}) {
    if (typeof originalReadEvent !== 'function') throw new Error('original readEvent is unavailable');
    const before = Number.isInteger(opts.before) ? opts.before : 0;
    const after = Number.isInteger(opts.after) ? opts.after : 0;
    const request = { sessionId, seq, before, after };
    const live = sessions.get(sessionId);
    const totalEvents = live && typeof live.seq === 'number' ? live.seq : null;
    const maxWindow = Math.max(settings.readWindowMax, before, after);
    const t0 = performance.now();
    const fast = tryReadLiveEvent({ sessions, request, maxWindow });
    const fastMs = performance.now() - t0;
    if (fast === null) throw new Error('fast path not applicable (session not live or invalid request)');
    const t1 = performance.now();
    const original = await originalReadEvent.apply(target, [request]);
    const originalMs = performance.now() - t1;
    let identical = false;
    try {
      identical = JSON.stringify(fast) === JSON.stringify(original);
    } catch {
      identical = false;
    }
    return {
      sessionId,
      seq,
      totalEvents,
      before,
      after,
      windowEvents: fast.events.length,
      fastMs: Math.round(fastMs * 1000) / 1000,
      originalMs: Math.round(originalMs * 1000) / 1000,
      speedup: Math.round((originalMs / Math.max(0.001, fastMs)) * 10) / 10,
      identical,
    };
  }

  // Diagnostic: call the *installed* wrapper (not originalReadEvent) and report the
  // stats delta it produced, so the live wrapper path can be exercised without a UI click.
  async function probeRead(sessionId, seq, opts = {}) {
    const request = {
      sessionId,
      seq,
      before: Number.isInteger(opts.before) ? opts.before : 1,
      after: Number.isInteger(opts.after) ? opts.after : 1,
    };
    const before = {
      calls: fastStats.calls,
      fastCalls: fastStats.fastCalls,
      fallbackCalls: fastStats.fallbackCalls,
      eventsCopied: fastStats.eventsCopied,
      eventsSkipped: fastStats.eventsSkipped,
      errors: fastStats.errors,
    };
    const t0 = performance.now();
    const result = await target.readEvent(request);
    const elapsedMs = performance.now() - t0;
    return {
      elapsedMs: Math.round(elapsedMs * 1000) / 1000,
      windowEvents: Array.isArray(result?.events) ? result.events.length : 0,
      targetSeq: result?.target?.seq,
      headerId: result?.session?.id,
      statsDelta: {
        calls: fastStats.calls - before.calls,
        fastCalls: fastStats.fastCalls - before.fastCalls,
        fallbackCalls: fastStats.fallbackCalls - before.fallbackCalls,
        eventsCopied: fastStats.eventsCopied - before.eventsCopied,
        eventsSkipped: fastStats.eventsSkipped - before.eventsSkipped,
        errors: fastStats.errors - before.errors,
      },
      totalStats: { ...fastStats, recentMs: fastStats.recentMs.slice() },
    };
  }

  // ---------------------------------------------------------------------------
  // status snapshot + persistence
  // ---------------------------------------------------------------------------
  function snapshotStatus() {
    const p = pool;
    return {
      ok: true,
      plugin: name,
      version: VERSION,
      pid: process.pid,
      startedAt,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      generatedAt: Date.now(),
      platform: process.platform,
      osRelease: os.release(),
      node: process.versions.node,
      topology: state.topology,
      topologyRefined: state.topologyRefined,
      topologyError: state.topologyError || undefined,
      settings,
      fastRead: {
        ...fastStats,
        recentMs: fastStats.recentMs.slice(),
        avgFastMs: fastStats.fastCalls > 0
          ? Math.round((fastStats.totalFastMs / fastStats.fastCalls) * 1000) / 1000
          : 0,
      },
      workerPool: p ? p.stats : null,
      warmup: warmup.status(),
      uiBusyUntil,
      corePatch: corePatcher.status(),
      routesRegistered,
      clientReport: state.clientReport,
  api: { globalSymbol: String(API_KEY), methods: ['status', 'benchmarkRead', 'probeRead', 'warmupNow', 'reloadClient', 'setClientConfig', 'flush', 'corePatchStatus', 'describeTopology'] },
    };
  }

  async function flushStatus() {
    try {
      await mkdir(DATA_DIR, { recursive: true });
      const tmp = `${STATUS_FILE}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(snapshotStatus(), null, 2), 'utf8');
      await rename(tmp, STATUS_FILE);
    } catch {
      // status file is diagnostics only; never surface write errors into Host traffic
    }
  }

  function scheduleFlush(delay = 400) {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushStatus();
    }, Math.max(50, delay));
    flushTimer.unref?.();
  }

  // ---------------------------------------------------------------------------
  // API + HTTP routes for the settings page
  // ---------------------------------------------------------------------------
  const api = {
    version: VERSION,
    status: () => snapshotStatus(),
    benchmarkRead,
    probeRead,
    reloadClient: () => {
      state.reloadClientRequested = true;
      return { ok: true, requestedAt: Date.now() };
    },
    setClientConfig: (patch = {}) => {
      const cmd = {};
      const next = {};
      if (typeof patch.lazyList === 'boolean') next.lazyList = patch.lazyList;
      if (typeof patch.pauseHiddenRaf === 'boolean') next.pauseHiddenRaf = patch.pauseHiddenRaf;
      if (typeof patch.interactiveScheduler === 'boolean') next.interactiveScheduler = patch.interactiveScheduler;
      if (Object.keys(next).length > 0) cmd.clientCfg = next;
      if (typeof patch.probeShell === 'string' && patch.probeShell.length > 0) cmd.probeShell = patch.probeShell.slice(0, 200);
      if (patch.debug && typeof patch.debug === 'object' && !Array.isArray(patch.debug)) cmd.debug = patch.debug;
      if (Object.keys(cmd).length === 0) return { ok: false, error: 'no supported client command keys' };
      cmd.at = Date.now();
      state.clientCommand = cmd;
      return { ok: true, queued: cmd };
    },
    warmupNow: () => {
      const ok = warmup.trigger();
      scheduleFlush(100);
      return { ok, phase: warmup.status().phase };
    },
    warmSession: (sessionId) => warmup.warmSession(sessionId),
    corePatchStatus: () => corePatcher.status(true),
    flush: () => flushStatus(),
    describeTopology: () => describeTopology(state.topology),
  };

  try {
    Object.defineProperty(globalThis, API_KEY, { value: api, configurable: true, enumerable: false, writable: false });
  } catch { /* ignore */ }
  try { ctx.provide('dshMtPerf', api); } catch { /* optional API */ }

  try {
    ctx.inject(['connection'], (c) => {
      const connection = c.get('connection');
      const register = typeof connection?.fetch?.register === 'function'
        ? connection.fetch.register.bind(connection.fetch)
        : undefined;
      if (!register) return;

      const statusHandler = async () => Response.json(snapshotStatus(), {
        headers: { 'cache-control': 'no-store' },
      });

      const configHandler = async (request) => {
        let body = null;
        try {
          const text = typeof request?.text === 'function' ? await request.text() : '';
          body = text ? JSON.parse(text) : {};
        } catch {
          return Response.json({ ok: false, error: 'invalid JSON body' }, { status: 400 });
        }
        if (!body || typeof body !== 'object') body = {};
        const warmupNow = body.warmupNow === true;
        const patch = { ...body };
        delete patch.warmupNow;
        settings = updateUserSettings(settings, patch);
        // apply scheduling-related changes immediately without requiring a reload
        const needsPool = ('workers' in patch) || ('maxBackgroundWorkers' in patch);
        if (needsPool) ensurePool();
        if ('warmupEnabled' in patch || 'warmupDelayMs' in patch || 'warmupMaxSessions' in patch || 'warmupMaxBytes' in patch || needsPool) {
          warmup.restart();
        }
        if (warmupNow) warmup.trigger();
        scheduleFlush(100);
        return Response.json({ ok: true, value: snapshotStatus() }, {
          headers: { 'cache-control': 'no-store' },
        });
      };

      const warmSessionHandler = async (request) => {
        let body = null;
        try {
          const text = typeof request?.text === 'function' ? await request.text() : '';
          body = text ? JSON.parse(text) : {};
        } catch {
          return Response.json({ ok: false, error: 'invalid JSON body' }, { status: 400 });
        }
        const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId : '';
        const result = await warmup.warmSession(sessionId);
        scheduleFlush(100);
        return Response.json(result, { headers: { 'cache-control': 'no-store' } });
      };

      const uiActivityHandler = async (request) => {
        let body = null;
        try {
          const text = typeof request?.text === 'function' ? await request.text() : '';
          body = text ? JSON.parse(text) : {};
        } catch { body = {}; }
        const until = Number(body && body.until);
        uiBusyUntil = Math.max(uiBusyUntil, Number.isFinite(until) ? until : Date.now() + 700);
        return Response.json({ ok: true, uiBusyUntil }, { headers: { 'cache-control': 'no-store' } });
      };

      // Renderer diagnostics uploaded by client.js (bounded DOM/perf summary only).
      const clientReportHandler = async (request) => {
        let body = null;
        try {
          const text = typeof request?.text === 'function' ? await request.text() : '';
          if (text.length > 200000) {
            return Response.json({ ok: false, error: 'client report too large' }, { status: 413 });
          }
          body = text ? JSON.parse(text) : null;
        } catch {
          return Response.json({ ok: false, error: 'invalid client report JSON' }, { status: 400 });
        }
        if (!body || typeof body !== 'object') {
          return Response.json({ ok: false, error: 'client report must be an object' }, { status: 400 });
        }
        state.clientReportCount += 1;
        state.clientReport = {
          receivedAt: Date.now(),
          seq: state.clientReportCount,
          report: body,
        };
        if (body.dom) {
          try {
            await mkdir(DATA_DIR, { recursive: true });
            await writeFile(join(DATA_DIR, 'client-dom.json'), JSON.stringify(state.clientReport, null, 2), 'utf8');
          } catch { /* diagnostic snapshot only */ }
        }
        scheduleFlush(100);
        const caps = Array.isArray(body.caps) ? body.caps : [];
        const reload = state.reloadClientRequested && caps.includes('client-reload-v1');
        if (reload) state.reloadClientRequested = false;
        let command = null;
        if (caps.includes('client-command-v1') && state.clientCommand) {
          command = state.clientCommand;
          state.clientCommand = null;
        }
        return Response.json({ ok: true, seq: state.clientReportCount, reload, command }, {
          headers: { 'cache-control': 'no-store' },
        });
      };

      // Settings-page-only guard for core patch mutations. Requires a one-shot
      // intent token fetched immediately before the click plus a same-origin
      // Origin header when the browser sends one. It is not an authorization
      // boundary against other scripts in the same page, only CSRF/accidental
      // cross-origin or GET-triggered mutation protection.
      const guardCoreMutation = (request) => {
        const headers = request && request.headers;
        const token = headers && typeof headers.get === 'function' ? headers.get(CORE_INTENT_HEADER) : null;
        if (!token || token !== coreIntentToken) {
          return Response.json({ ok: false, code: 'INTENT_REQUIRED', error: '核心补丁仅可通过设置页按钮调用。' }, {
            status: 403,
            headers: { 'cache-control': 'no-store' },
          });
        }
        const origin = typeof headers.get === 'function' ? headers.get('origin') : null;
        if (origin) {
          let originHost = null;
          try { originHost = new URL(origin).host; } catch { /* invalid origin */ }
          const host = headers.get('host');
          if (!originHost || !host || originHost !== host) {
            return Response.json({ ok: false, code: 'CROSS_ORIGIN', error: '已拒绝跨源核心补丁请求。' }, {
              status: 403,
              headers: { 'cache-control': 'no-store' },
            });
          }
        }
        // Rotate immediately: a second request must fetch a fresh status first.
        coreIntentToken = randomBytes(24).toString('hex');
        return null;
      };

      const coreStatusHandler = async () => Response.json({
        ok: true,
        corePatch: corePatcher.status(true),
        intentToken: coreIntentToken,
      }, { headers: { 'cache-control': 'no-store' } });

      const coreApplyHandler = async (request) => {
        const denied = guardCoreMutation(request);
        if (denied) return denied;
        try {
          const result = await corePatcher.apply();
          scheduleFlush(100);
          return Response.json({ ...result, corePatch: corePatcher.status(true) }, { headers: { 'cache-control': 'no-store' } });
        } catch (error) {
          return Response.json({
            ok: false,
            error: String(error && error.message ? error.message : error),
            code: error && error.code ? error.code : 'APPLY_FAILED',
            detail: error && error.detail ? error.detail : null,
            corePatch: corePatcher.status(true),
          }, { headers: { 'cache-control': 'no-store' } });
        }
      };

      const coreRestoreHandler = async (request) => {
        const denied = guardCoreMutation(request);
        if (denied) return denied;
        try {
          const result = await corePatcher.restore();
          scheduleFlush(100);
          return Response.json({ ...result, corePatch: corePatcher.status(true) }, { headers: { 'cache-control': 'no-store' } });
        } catch (error) {
          return Response.json({
            ok: false,
            error: String(error && error.message ? error.message : error),
            code: error && error.code ? error.code : 'RESTORE_FAILED',
            corePatch: corePatcher.status(true),
          }, { headers: { 'cache-control': 'no-store' } });
        }
      };

      const routes = [
        ['/api/dsh-mt-perf/status', statusHandler],
        ['/api/dsh-mt-perf/config', configHandler],
        ['/api/dsh-mt-perf/warm-session', warmSessionHandler, ['POST']],
        ['/api/dsh-mt-perf/ui-activity', uiActivityHandler, ['POST']],
        ['/api/dsh-mt-perf/client-report', clientReportHandler],
        ['/api/dsh-mt-perf/core-patch/status', coreStatusHandler, ['GET']],
        ['/api/dsh-mt-perf/core-patch/apply', coreApplyHandler, ['POST']],
        ['/api/dsh-mt-perf/core-patch/restore', coreRestoreHandler, ['POST']],
      ];
      for (const [path, handler, methods = ['GET', 'POST']] of routes) {
        try {
          c.effect(
            () => {
              const dispose = register({ path, methods, requestBody: 'buffered', fetch: handler });
              if (typeof dispose !== 'function') return dispose;
              routesRegistered += 1;
              return () => {
                routesRegistered = Math.max(0, routesRegistered - 1);
                dispose();
              };
            },
            `dsh-mt-perf-win11: ${path}`,
          );
        } catch (error) {
          logger.warn(`route registration failed for ${path}: ${error?.message ?? error}`);
        }
      }
    });
  } catch (error) {
    logger.warn(`connection routes unavailable: ${error?.message ?? error}`);
  }

  // ---------------------------------------------------------------------------
  // activation
  // ---------------------------------------------------------------------------
  installFastRead();
  ensurePool();
  warmup.schedule();
  scheduleFlush(300);

  statusInterval = setInterval(() => { flushStatus(); }, settings.statusIntervalMs);
  statusInterval.unref?.();

  // Refine the heuristic topology with authoritative WMI data a moment later.
  refineTopologyWithWindows({ timeoutMs: 6000 }).then((topology) => {
    if (!topology) return;
    state.topology = topology;
    state.topologyRefined = true;
    if (pool) pool.setMaxWorkers(desiredWorkers());
    logger.info(`topology: ${describeTopology(topology)}; background workers: ${desiredWorkers()}`);
    scheduleFlush(100);
  }).catch((error) => {
    state.topologyError = String(error?.message ?? error);
  });

  disposeEffect = () => {
    if (statusInterval) { clearInterval(statusInterval); statusInterval = null; }
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    try { warmup.stop(); } catch { /* ignore */ }
    try { if (pool) pool.shutdown(); } catch { /* ignore */ }
    pool = null;
    if (installedWrapper && target.readEvent === installedWrapper) {
      target.readEvent = originalReadEvent;
      delete target[INSTALLED];
    } else if (installedWrapper) {
      // accessor identity may not match; restore unconditionally like other service wrappers
      target.readEvent = originalReadEvent;
      delete target[INSTALLED];
    }
    try { delete globalThis[API_KEY]; } catch { /* ignore */ }
  };

  try {
    ctx.effect(() => disposeEffect, 'dsh-mt-perf-win11.cleanup()');
  } catch {
    // If effect registration is unavailable the plugin still works until process exit.
  }
}

export default { name, inject, apply };
