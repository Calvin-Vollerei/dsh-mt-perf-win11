// Bounded, live-session fast path for ctx.sessionQuery.readEvent().
//
// The stock SessionQueryEngine.readEvent() builds a "detached live snapshot" of the
// ENTIRE session via snapshotLive():
//     header: structuredClone(session.header)
//     events: session.snapshotEvents().map((event) => structuredClone(event))
// and only then slices out [seq-before, seq+after] and clones the target again.
// On a 20k-event session that is 1-2+ seconds of synchronous main-thread work per click.
//
// This module asks the live Session for just the requested window:
//   - session.seq gives the event count in O(1)
//   - session.snapshotEvents(startSeq, endSeq+1) slices only that window (O(window))
//   - only target + context events are structuredCloned
// The returned shape matches the engine's readEvent result:
//   { session, inheritedEventCount, target, events, startSeq, endSeq }
//
// Semantics: stored live events are already validated canonical events; we clone the
// requested window and mirror the engine's deep-freeze of the detached message payload.
// We intentionally skip re-running adoptSessionEvent()'s full schema validation because
// the event comes from the validated live log, not an untrusted import boundary.

const MESSAGE_EVENT_TYPES = new Set([
  'developer/message',
  'system/message',
  'assistant/message',
  'tool/result',
]);

/** Hidden per-result diagnostics consumed by the plugin wrapper (symbol keys are not serialized). */
export const READ_META = Symbol.for('dsh-mt-perf-win11.read-meta');

/** Recursively freeze a plain JSON value (cycle-safe, iterative to avoid call-stack limits). */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  const seen = new Set();
  const stack = [value];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === null || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    if (!Object.isFrozen(cur)) Object.freeze(cur);
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i += 1) {
        const child = cur[i];
        if (child !== null && typeof child === 'object') stack.push(child);
      }
    } else {
      for (const key of Object.keys(cur)) {
        const child = cur[key];
        if (child !== null && typeof child === 'object') stack.push(child);
      }
    }
  }
  return value;
}

/** Clone one live event and mirror snapshotSessionEvent's message freeze. */
export function cloneSessionEventForRead(event) {
  const copy = structuredClone(event);
  try {
    if (copy && typeof copy === 'object' && copy.data && typeof copy.data === 'object') {
      if (copy.type === 'user/message') {
        deepFreeze(copy.data);
      } else if (MESSAGE_EVENT_TYPES.has(copy.type)) {
        if (copy.data.message && typeof copy.data.message === 'object') deepFreeze(copy.data.message);
      }
    }
  } catch {
    // freezing is a best-effort parity detail; the clone itself is already detached
  }
  return copy;
}

export function makeSessionQueryError(message, code) {
  const error = new Error(message);
  error.name = 'SessionQueryError';
  error.code = code;
  return error;
}

function normalizeWindow(name, value, max) {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0 || value > max) return null;
  // The stock engine throws SESSION_QUERY_INVALID_WINDOW for bad values. Returning null
  // makes the caller fall back to the original method, which rejects before its clone.
  return value;
}

/**
 * Try to answer readEvent from a live session without snapshotting the whole session.
 *
 * @param {object} opts
 * @param {object} opts.sessions  ctx.sessions service (must expose get(sessionId))
 * @param {object} opts.request   readEvent request: { sessionId, seq, before?, after? }
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.maxWindow=50]
 * @returns {object|null} result object, or null when the original implementation must run
 */
export function tryReadLiveEvent({ sessions, request, signal, maxWindow = 50 }) {
  if (!request || typeof request !== 'object') return null;
  const limit = Number.isInteger(maxWindow) && maxWindow >= 0 ? maxWindow : 50;
  const before = normalizeWindow('before', request.before, limit);
  const after = normalizeWindow('after', request.after, limit);
  if (before === null || after === null) return null;
  const sessionId = request.sessionId;
  const seq = request.seq;
  if (typeof sessionId !== 'string' || !Number.isInteger(seq) || seq < 0) return null;

  const live = typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined;
  if (live === undefined || live === null || typeof live.snapshotEvents !== 'function') return null;

  if (signal && typeof signal.throwIfAborted === 'function') signal.throwIfAborted();

  // O(1) event count from the live Session. Fall back to a full array read only if the
  // live object does not expose a numeric seq.
  let total;
  if (typeof live.seq === 'number' && Number.isInteger(live.seq)) total = live.seq;
  else if (typeof live.seq === 'number') total = Math.trunc(live.seq);
  else total = live.snapshotEvents().length;

  if (seq >= total) {
    throw makeSessionQueryError(`session "${sessionId}" has no event at seq ${seq}`, 'SESSION_QUERY_EVENT_NOT_FOUND');
  }
  const startSeq = Math.max(0, seq - before);
  const endSeq = Math.min(total - 1, seq + after);
  const rawWindow = live.snapshotEvents(startSeq, endSeq + 1);
  if (!Array.isArray(rawWindow) && typeof rawWindow?.length !== 'number') return null;
  const targetRaw = rawWindow[seq - startSeq];
  if (targetRaw === undefined || targetRaw === null || targetRaw.seq !== seq) {
    throw makeSessionQueryError(`session "${sessionId}" has no event at seq ${seq}`, 'SESSION_QUERY_EVENT_NOT_FOUND');
  }

  const targetSnapshot = cloneSessionEventForRead(targetRaw);
  const events = new Array(rawWindow.length);
  for (let i = 0; i < rawWindow.length; i += 1) {
    const event = rawWindow[i];
    events[i] = event === targetRaw ? targetSnapshot : cloneSessionEventForRead(event);
  }
  return {
    session: structuredClone(live.header),
    inheritedEventCount: live.inheritedEventCount,
    target: targetSnapshot,
    events,
    startSeq,
    endSeq,
    // hidden diagnostics for the wrapper; not part of the engine-visible enumerable shape
    [READ_META]: { totalEvents: total, windowEvents: rawWindow.length },
  };
}

/** Number of events a stock snapshotLive() would clone for a session of `total` events. */
export function stockCloneCount(total) {
  return total + 1; // every event + header
}

/** Number of events the fast path clones for a given window. */
export function fastCloneCount(before, after, total, seq = 0) {
  const b = typeof before === 'number' && before >= 0 ? before : 0;
  const a = typeof after === 'number' && after >= 0 ? after : 0;
  const start = Math.max(0, seq - b);
  const end = Math.min(total - 1, seq + a);
  return Math.max(0, end - start + 1);
}

export function summarizeReadResult(result) {
  return {
    inheritedEventCount: result.inheritedEventCount,
    startSeq: result.startSeq,
    endSeq: result.endSeq,
    targetSeq: result.target?.seq,
    events: result.events?.length ?? 0,
    headerId: result.session?.id,
  };
}
