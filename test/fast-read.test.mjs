import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  tryReadLiveEvent,
  cloneSessionEventForRead,
  makeSessionQueryError,
  deepFreeze,
} from '../lib/fast-read.js';

/** Mimic the live dsh Session API surface used by SessionCorpus.snapshotLive(). */
function makeLiveSession(eventCount, textLength = 24) {
  const events = [];
  for (let i = 0; i < eventCount; i += 1) {
    events.push({
      seq: i,
      time: 1790000000000 + i,
      type: i % 3 === 0 ? 'assistant/message' : i % 3 === 1 ? 'tool/result' : 'user/message',
      data: i % 3 === 2
        ? { turn: 1, text: `user-${i}-` + 'x'.repeat(textLength) }
        : { turn: 1, step: i, message: { role: i % 3 === 0 ? 'assistant' : 'tool', content: [{ type: 'text', text: `payload-${i}-` + 'y'.repeat(textLength) }] } },
    });
  }
  let cached = null;
  let cachedAt = -1;
  const live = {
    header: { id: 'session-test', version: 4, createdAt: 1, cwd: 'C:\\\\test' },
    inheritedEventCount: 3,
    get seq() { return events.length; },
    /** Mirror Session.snapshotEvents(from, toExclusive) caching behavior. */
    snapshotEvents(fromSeq = 0, toSeqExclusive = events.length) {
      if (fromSeq === 0 && toSeqExclusive === events.length) {
        if (cached === null || cachedAt !== events.length) {
          cached = Object.freeze(events.slice());
          cachedAt = events.length;
        }
        return cached;
      }
      return Object.freeze(events.slice(fromSeq, toSeqExclusive));
    },
    push(event) { events.push(event); cached = null; },
    raw: events,
  };
  return live;
}

/** Simulate stock SessionQueryEngine.readEvent's snapshotLive cost & result. */
function stockReadEvent(live, request) {
  const total = live.seq;
  // snapshotLive: structuredClone(header) + snapshotEvents().map(structuredClone)
  const header = structuredClone(live.header);
  const allEvents = live.snapshotEvents().map((event) => cloneSessionEventForRead(event));
  const before = request.before === undefined ? 0 : request.before;
  const after = request.after === undefined ? 0 : request.after;
  const seq = request.seq;
  const target = allEvents[seq];
  if (target === undefined || target.seq !== seq) throw makeSessionQueryError(`session "${request.sessionId}" has no event at seq ${seq}`, 'SESSION_QUERY_EVENT_NOT_FOUND');
  const startSeq = Math.max(0, seq - before);
  const endSeq = Math.min(total - 1, seq + after);
  const targetSnapshot = target;
  const events = allEvents.slice(startSeq, endSeq + 1).map((event) => (event === target ? targetSnapshot : event));
  return { session: header, inheritedEventCount: live.inheritedEventCount, target: targetSnapshot, events, startSeq, endSeq };
}

function fakeSessions(live) {
  return { get(id) { return id === live.header.id ? live : undefined; } };
}

test('fast path is byte-for-byte JSON-equal to stock readEvent across windows', () => {
  const live = makeLiveSession(1200, 40);
  const sessions = fakeSessions(live);
  const cases = [
    { seq: 0, before: undefined, after: undefined },
    { seq: 0, before: 5, after: 5 },
    { seq: 600, before: 0, after: 0 },
    { seq: 600, before: 50, after: 50 },
    { seq: 1199, before: 50, after: 50 },
    { seq: 12, before: 0, after: 7 },
  ];
  for (const c of cases) {
    const request = { sessionId: live.header.id, ...c };
    const fast = tryReadLiveEvent({ sessions, request, maxWindow: 50 });
    assert.ok(fast, 'fast path should handle live request');
    const stock = stockReadEvent(live, { ...request, before: c.before ?? 0, after: c.after ?? 0 });
    assert.equal(JSON.stringify(fast), JSON.stringify(stock), `mismatch at ${JSON.stringify(c)}`);
    assert.equal(fast.target.seq, c.seq);
    assert.equal(fast.events.length, stock.events.length);
    assert.equal(fast.startSeq, stock.startSeq);
    assert.equal(fast.endSeq, stock.endSeq);
    assert.equal(Object.isFrozen(fast.target.data.message ?? fast.target.data), true);
  }
});

test('fast path handles live appends and snapshot cache invalidation', () => {
  const live = makeLiveSession(10, 8);
  const sessions = fakeSessions(live);
  live.push({ seq: 10, time: 1790000010000, type: 'user/message', data: { turn: 2, text: 'new' } });
  const res = tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 10, before: 2, after: 2 }, maxWindow: 50 });
  assert.ok(res);
  assert.equal(res.startSeq, 8);
  assert.equal(res.endSeq, 10);
  assert.equal(res.events.length, 3);
  assert.equal(res.target.data.text, 'new');
});

test('fast path falls back (returns null) for cold / absent / invalid windows', () => {
  const live = makeLiveSession(30, 4);
  const sessions = fakeSessions(live);
  assert.equal(tryReadLiveEvent({ sessions, request: { sessionId: 'missing', seq: 0 } }), null);
  assert.equal(tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 0, before: -1 } }), null);
  assert.equal(tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 0, after: 51 }, maxWindow: 50 }), null);
  assert.equal(tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 0, before: 1.5 } }), null);
  assert.equal(tryReadLiveEvent({ sessions, request: null }), null);
  assert.equal(tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: -1 } }), null);
  // live object without snapshotEvents => null
  assert.equal(tryReadLiveEvent({ sessions: { get: () => ({ seq: 1 }) }, request: { sessionId: 'x', seq: 0 } }), null);
});

test('fast path throws SESSION_QUERY_EVENT_NOT_FOUND for missing seq', () => {
  const live = makeLiveSession(5, 4);
  const sessions = fakeSessions(live);
  assert.throws(
    () => tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 99 } }),
    (error) => error.code === 'SESSION_QUERY_EVENT_NOT_FOUND' && error.name === 'SessionQueryError',
  );
});

test('fast path skips cloning the rest of the session (20k events)', () => {
  const live = makeLiveSession(20000, 28);
  const sessions = fakeSessions(live);
  // Warm up caches so we compare the real clone work, not first-call setup.
  tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 100, before: 0, after: 0 } });
  stockReadEvent(live, { sessionId: live.header.id, seq: 100, before: 0, after: 0 });

  let stockMs = Infinity;
  let fastMs = Infinity;
  for (let round = 0; round < 3; round += 1) {
    let t0 = performance.now();
    const stock = stockReadEvent(live, { sessionId: live.header.id, seq: 15000, before: 2, after: 2 });
    const s = performance.now() - t0;
    t0 = performance.now();
    const fast = tryReadLiveEvent({ sessions, request: { sessionId: live.header.id, seq: 15000, before: 2, after: 2 }, maxWindow: 50 });
    const f = performance.now() - t0;
    assert.equal(fast.events.length, 5);
    assert.equal(stock.events.length, 5);
    if (s < stockMs) stockMs = s;
    if (f < fastMs) fastMs = f;
  }
  console.log(`# fast-read 20k events: stock=${stockMs.toFixed(2)}ms fast=${fastMs.toFixed(3)}ms speedup=${(stockMs / Math.max(0.001, fastMs)).toFixed(1)}x`);
  assert.ok(fastMs < stockMs / 5, `expected fast path to be much cheaper (stock ${stockMs}ms, fast ${fastMs}ms)`);
});

test('deepFreeze handles nested structures and cycles defensively', () => {
  const a = { x: [1, { y: 2 }] };
  a.self = a;
  deepFreeze(a);
  assert.equal(Object.isFrozen(a), true);
  assert.equal(Object.isFrozen(a.x), true);
  assert.equal(Object.isFrozen(a.x[1]), true);
});
