// Persistent settings for dsh-mt-perf-win11.
// Priority: defaults < cordis.patch.yml row config < ~/.dsh/dsh-mt-perf-win11/config.json
// UI toggles written through POST /api/dsh-mt-perf/config are stored in the last layer.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DATA_DIR = join(homedir(), '.dsh', 'dsh-mt-perf-win11');
export const CONFIG_FILE = join(DATA_DIR, 'config.json');
export const STATUS_FILE = join(DATA_DIR, 'status.json');

export const DEFAULTS = Object.freeze({
  fastReadEvent: true,
  workers: true,
  maxBackgroundWorkers: 4,
  warmupEnabled: true,
  warmupDelayMs: 15000,
  warmupMinBytes: 2 * 1024 * 1024,
  warmupMaxSessions: 50,
  warmupMaxBytes: 1024 * 1024 * 1024,
  warmupChunkBytes: 4 * 1024 * 1024,
  warmupPauseMs: 8,
  workerIdleMs: 30000,
  statusIntervalMs: 2000,
  readWindowMax: 50,
});

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function int(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeSettings(raw, base = DEFAULTS) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = { ...base };
  out.fastReadEvent = bool(r.fastReadEvent, base.fastReadEvent);
  out.workers = bool(r.workers, base.workers);
  out.maxBackgroundWorkers = int(r.maxBackgroundWorkers, 1, 16, base.maxBackgroundWorkers);
  out.warmupEnabled = bool(r.warmupEnabled, base.warmupEnabled);
  out.warmupDelayMs = int(r.warmupDelayMs, 0, 10 * 60 * 1000, base.warmupDelayMs);
  out.warmupMinBytes = int(r.warmupMinBytes, 0, Number.MAX_SAFE_INTEGER, base.warmupMinBytes);
  out.warmupMaxSessions = int(r.warmupMaxSessions, 0, 1000, base.warmupMaxSessions);
  out.warmupMaxBytes = int(r.warmupMaxBytes, 0, Number.MAX_SAFE_INTEGER, base.warmupMaxBytes);
  out.warmupChunkBytes = int(r.warmupChunkBytes, 64 * 1024, 64 * 1024 * 1024, base.warmupChunkBytes);
  out.warmupPauseMs = int(r.warmupPauseMs, 0, 5000, base.warmupPauseMs);
  out.workerIdleMs = int(r.workerIdleMs, 1000, 10 * 60 * 1000, base.workerIdleMs);
  out.statusIntervalMs = int(r.statusIntervalMs, 500, 60000, base.statusIntervalMs);
  out.readWindowMax = int(r.readWindowMax, 0, 1000, base.readWindowMax);
  return out;
}

function readJsonFile(path) {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

export function loadSettings(rowConfig = {}) {
  const persisted = readJsonFile(CONFIG_FILE) || {};
  const merged = { ...DEFAULTS, ...(rowConfig && typeof rowConfig === 'object' ? rowConfig : {}), ...persisted };
  return sanitizeSettings(merged, DEFAULTS);
}

/**
 * Persist a validated patch to config.json and return the updated settings view.
 * Only a subset of DEFAULTS is updateable via API (see the inline allowed lists below:
 * fastReadEvent, workers, warmupEnabled, maxBackgroundWorkers, warmupDelayMs,
 * warmupMaxSessions, warmupMaxBytes, warmupMinBytes); other keys are file/row-config only.
 * Booleans and numbers are clamped to safe ranges.
 */
export function updateUserSettings(settings, patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const allowed = {};
  for (const key of ['fastReadEvent', 'workers', 'warmupEnabled']) {
    if (typeof p[key] === 'boolean') allowed[key] = p[key];
  }
  for (const key of ['maxBackgroundWorkers', 'warmupDelayMs', 'warmupMaxSessions', 'warmupMaxBytes', 'warmupMinBytes']) {
    if (p[key] !== undefined) allowed[key] = p[key];
  }
  const next = sanitizeSettings({ ...settings, ...allowed }, settings);
  try {
    mkdirSync(dirname(CONFIG_FILE), { recursive: true });
    const existing = readJsonFile(CONFIG_FILE) || {};
    writeFileSync(CONFIG_FILE, JSON.stringify({ ...existing, ...allowed, updatedAt: Date.now() }, null, 2), 'utf8');
  } catch {
    // persistence failure must not break the live toggle
  }
  return next;
}

export { readJsonFile };
