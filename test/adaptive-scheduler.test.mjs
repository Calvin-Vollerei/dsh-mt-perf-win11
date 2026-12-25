// Unit tests for the interaction-first adaptive stream scheduler embedded in client.js.
// The browser client is loaded in a VM with a minimal module-loader shim so the
// exact shipped implementation is exercised (no duplicate copy of the scheduler).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'client.js'), 'utf8');
let factory;
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  TextEncoder,
  window: {
    __ModuleLoader__: {
      load(def) { factory = def.factory; }
    }
  }
};
vm.runInNewContext(source, sandbox, { filename: 'client.js' });
assert.equal(typeof factory, 'function', 'client module factory captured');
const ReactStub = {
  createElement() { return null; },
  useState() { return [null, () => {}]; },
  useEffect() {},
  useRef() { return { current: null }; },
  memo(x) { return x; }
};
const clientExports = factory((id) => {
  if (id === 'react') return ReactStub;
  throw new Error('unexpected require: ' + id);
});
const adaptive = clientExports.__adaptive;
assert.ok(adaptive && adaptive.createScheduler, 'adaptive test API exported');

class FakeClock {
  constructor() { this.t = 0; this.seq = 0; this.timers = new Map(); }
  setTimeout(fn, ms) {
    const id = ++this.seq;
    this.timers.set(id, { id, due: this.t + Math.max(1, Number(ms) || 0), fn });
    return id;
  }
  clearTimeout(id) { this.timers.delete(id); }
  advance(ms) {
    const target = this.t + ms;
    let guard = 0;
    for (;;) {
      let next = null;
      for (const timer of this.timers.values()) {
        if (timer.due <= target && (!next || timer.due < next.due || (timer.due === next.due && timer.id < next.id))) next = timer;
      }
      if (!next) break;
      if (++guard > 100000) throw new Error('timer loop');
      this.timers.delete(next.id);
      this.t = next.due;
      next.fn();
    }
    this.t = target;
  }
}

class FakeTarget {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn, options) {
    const list = this.listeners.get(type) || [];
    list.push({ fn, options });
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter(entry => entry.fn !== fn));
  }
  dispatch(type, event = {}) {
    event.type = type;
    for (const entry of [...(this.listeners.get(type) || [])]) entry.fn(event);
  }
  count(type) { return (this.listeners.get(type) || []).length; }
  totalListeners() {
    let n = 0;
    for (const list of this.listeners.values()) n += list.length;
    return n;
  }
}

class FakePerformanceObserver {
  static active = [];
  constructor(callback) { this.callback = callback; this.options = null; this.disconnected = false; }
  observe(options) { this.options = options; FakePerformanceObserver.active.push(this); }
  disconnect() { this.disconnected = true; }
  static reset() { this.active = []; }
  static fire(type, entries) {
    for (const observer of [...this.active]) {
      if (!observer.disconnected && observer.options && observer.options.type === type) {
        // Browser PerformanceObserver callbacks receive PerformanceObserverEntryList
        // (getEntries()), not an Array; keep the fake faithful to that contract.
        observer.callback({ getEntries: () => entries }, observer);
      }
    }
  }
}

function makeMux(ownMethods = true) {
  const proto = {
    socket: { id: 1 },
    received: [],
    sent: [],
    receive(socket, data) {
      if (socket !== this.socket) return;
      this.received.push(data);
    },
    send(socket, message) { this.sent.push({ socket, message }); }
  };
  const mux = Object.create(proto);
  if (ownMethods) {
    mux.receive = proto.receive;
    mux.send = proto.send;
  }
  return mux;
}

function chunk(streamId, index, attemptId = 'attempt-a', revision = index) {
  return JSON.stringify({
    type: 'item',
    streamId,
    value: {
      type: 'assistant-stream',
      frame: {
        type: 'chunk',
        attemptId,
        revision,
        index,
        time: index,
        chunk: { type: 'text-delta', text: 'token-' + index }
      }
    }
  });
}

function barrierEvent(seq = 1, type = 'tool/result') {
  return JSON.stringify({ type: 'item', streamId: 'follow-1', value: { type: 'event', event: { type, seq, time: seq, data: {} } } });
}

function setup(options = {}) {
  FakePerformanceObserver.reset();
  const clock = new FakeClock();
  const win = new FakeTarget();
  const doc = new FakeTarget();
  doc.visibilityState = 'visible';
  let nodes = options.nodes ?? 1000;
  doc.getElementsByTagName = () => ({ length: nodes });
  const mux = makeMux(options.ownMethods !== false);
  const origReceive = mux.receive;
  const origSend = mux.send;
  const generation = options.generation || null;
  const config = Object.assign({
    quietMinMs: 100,
    quietMaxMs: 300,
    maxHoldMinMs: 600,
    maxHoldMaxMs: 2000,
    batchMaxMs: 200,
    sliceMaxFrames: 96,
    sliceMinFrames: 12,
    drainGapMinMs: 20,
    drainGapMaxMs: 120
  }, options.config || {});
  const scheduler = adaptive.createScheduler({
    mux,
    generation,
    config,
    deps: {
      now: () => clock.t,
      setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
      clearTimeout: (id) => clock.clearTimeout(id),
      requestAnimationFrame: (cb) => clock.setTimeout(() => cb(clock.t), 16),
      cancelAnimationFrame: (id) => clock.clearTimeout(id),
      getWindow: () => win,
      getDocument: () => doc,
      PerformanceObserver: FakePerformanceObserver,
      TextEncoder
    }
  });
  scheduler.install();
  const winListeners = win.totalListeners();
  const docListeners = doc.totalListeners();
  return { clock, win, doc, mux, scheduler, origReceive, origSend, winListeners, docListeners, setNodes: (n) => { nodes = n; } };
}

function sendChunks(ctx, count, startIndex = 0, streamId = 'follow-1') {
  for (let i = 0; i < count; i += 1) {
    ctx.mux.receive(ctx.mux.socket, chunk(streamId, startIndex + i));
  }
}

function deliveredIndices(ctx) {
  return ctx.mux.received
    .map((raw) => JSON.parse(raw))
    .filter((outer) => outer && outer.value && outer.value.type === 'assistant-stream'
      && outer.value.frame && outer.value.frame.type === 'chunk')
    .map((outer) => outer.value.frame.index);
}

function assertQueueInvariant(ctx) {
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.deferredFrames, snap.flushedFrames + snap.queuedFrames, 'strict FIFO accounting');
  assert.equal(snap.queuedFrames, snap.queuedFrames | 0);
  assert.ok(snap.queuedFrames <= snap.maxQueueFrames);
}

test('adaptive policy: window size bias, jank gain, threshold monotonicity and decay', () => {
  const clock = new FakeClock();
  const low = adaptive.createPolicy({ pressureDecayMs: 7000 }, () => clock.t);
  low.setNodeCount(1200);
  const calm = low.compute();
  assert.equal(calm.mode, 'calm');
  assert.equal(calm.batchMs, 0);

  const big = adaptive.createPolicy({}, () => clock.t);
  big.setNodeCount(18000);
  const large = big.compute();
  assert.ok(large.sizeBias > 0.25 && large.sizeBias <= 0.32);
  assert.equal(large.mode, 'guarded');
  assert.ok(large.quietMs > calm.quietMs);
  assert.ok(large.maxHoldMs > calm.maxHoldMs);
  assert.ok(large.batchMs > 0);
  assert.ok(large.drainGapMs > calm.drainGapMs);

  low.setNodeCount(1200);
  const gain = low.noteJank('loaf', 650, 560);
  assert.ok(gain >= 0.5 && gain <= 0.65);
  const critical = low.compute();
  assert.equal(critical.mode, 'critical');
  assert.ok(critical.quietMs > calm.quietMs);
  assert.ok(critical.maxHoldMs > calm.maxHoldMs);
  assert.ok(critical.batchMs > calm.batchMs);
  assert.ok(critical.serviceMs >= 600, 'observed jank duration feeds service-time estimate');
  assert.ok(critical.drainGapMs > calm.drainGapMs);

  clock.advance(3500);
  const decayed = low.compute();
  assert.ok(decayed.pressure < critical.pressure, 'pressure decays over time');
  assert.ok(decayed.maxHoldMs < critical.maxHoldMs);

  const beforeInput = low.compute().pressure;
  assert.ok(low.noteInputDuration(240) > 0);
  assert.ok(low.compute().pressure > beforeInput);
  assert.equal(low.noteInputDuration(30), 0, 'fast input does not add pressure');
});

test('chunk envelope classifier accepts only dense assistant-stream chunk frames', () => {
  const parsed = JSON.parse(chunk('s', 2));
  assert.equal(adaptive.isChunkEnvelope(parsed), true);
  for (const bad of [
    null,
    {},
    { type: 'item', streamId: 's', value: { type: 'assistant-stream', frame: { type: 'start', attemptId: 'a', revision: 1, index: 0 } } },
    { type: 'item', streamId: 's', value: { type: 'assistant-stream', frame: { type: 'chunk', attemptId: 'a', revision: 1 } } },
    { type: 'item', streamId: 's', value: { type: 'event', event: { type: 'tool/result' } } }
  ]) assert.equal(adaptive.isChunkEnvelope(bad), false);
});

test('calm healthy session passes chunks directly without batching', () => {
  const ctx = setup({ nodes: 1000 });
  sendChunks(ctx, 3);
  assert.equal(ctx.mux.received.length, 3);
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2]);
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.deferredFrames, 0);
  assert.equal(snap.passthroughFrames, 3);
  assert.equal(snap.installed, true);
  assert.equal(snap.enabled, true);
  assert.equal(snap.active, false);
  assert.equal(snap.mode, 'calm');
});

test('user activity defers chunks; a barrier flushes all queued chunks first in exact order', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 4);
  assert.equal(ctx.mux.received.length, 0, 'no chunk delivered while typing');
  let snap = ctx.scheduler.snapshot();
  assert.equal(snap.active, true);
  assert.equal(snap.deferredFrames, 4);
  assert.equal(snap.queuedFrames, 4);
  assertQueueInvariant(ctx);

  const event = barrierEvent(99);
  ctx.mux.receive(ctx.mux.socket, event);
  assert.equal(ctx.mux.received.length, 5);
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2, 3]);
  assert.equal(ctx.mux.received[4], event, 'barrier frame is preserved byte-for-byte');
  snap = ctx.scheduler.snapshot();
  assert.equal(snap.barrierFlushes, 1);
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.flushedFrames, 4);
  assert.equal(snap.flushesByReason.barrier, 1);
  assertQueueInvariant(ctx);
});

test('a barrier on an unrelated logical stream does not release deferred follow chunks', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 3);
  assert.equal(ctx.mux.received.length, 0);
  const projection = JSON.stringify({ type: 'item', streamId: 'control-stream-9', value: { type: 'projection', sessionId: 's', seq: 1, changes: [] } });
  ctx.mux.receive(ctx.mux.socket, projection);
  assert.equal(ctx.mux.received.length, 1, 'only the unrelated barrier is delivered');
  assert.equal(ctx.mux.received[0], projection);
  let snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 3, 'follow stream remains deferred');
  assert.equal(snap.barrierFlushes, 0);
  assertQueueInvariant(ctx);

  const event = barrierEvent(100);
  ctx.mux.receive(ctx.mux.socket, event);
  assert.equal(ctx.mux.received.length, 5);
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2]);
  assert.equal(ctx.mux.received[4], event);
  snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.barrierFlushes, 1);
  assertQueueInvariant(ctx);
});

test('idle after the quiet window drains the queued stream and stops monitoring', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 5);
  assert.equal(ctx.mux.received.length, 0);
  ctx.clock.advance(99);
  assert.equal(ctx.mux.received.length, 0, 'still active inside the quiet window');
  ctx.clock.advance(2);
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2, 3, 4]);
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.active, false);
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.flushesByReason.idle, 1);
  assert.equal(ctx.scheduler._state.rafId, null, 'rAF monitor stopped after idle drain');
  assertQueueInvariant(ctx);
});

test('continuous activity releases the queued batch at max-age without starvation or loss', () => {
  const ctx = setup({ config: { pressureDecayMs: 1e9 } });
  ctx.scheduler.reportJank(900, 800);
  ctx.scheduler.reportJank(900, 800);
  ctx.scheduler.reportJank(900, 800);
  const p0 = ctx.scheduler.snapshot();
  assert.equal(p0.mode, 'critical');
  assert.equal(p0.maxHoldMs, 2000);
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 30);
  assert.equal(ctx.mux.received.length, 0);
  // Keep the user active at 100 ms intervals. No idle flush may happen.
  const step = 100;
  let elapsed = 0;
  while (elapsed < 1900) {
    ctx.win.dispatch('keydown');
    ctx.clock.advance(step);
    elapsed += step;
    assert.equal(ctx.mux.received.length, 0, 'must not flush before max-age while active');
  }
  while (elapsed < 2300) {
    ctx.win.dispatch('keydown');
    ctx.clock.advance(step);
    elapsed += step;
  }
  assert.equal(ctx.mux.received.length, 30, 'one max-age flush delivers the whole queue in one batch');
  assert.deepEqual(deliveredIndices(ctx), Array.from({ length: 30 }, (_, i) => i));
  let snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.flushesByReason['max-age'], 1);
  assert.equal(snap.active, true);
  assert.ok(snap.maxObservedDelayMs >= 1900);
  assertQueueInvariant(ctx);
});

test('critical pressure drains the idle backlog in one coalesced commit, preserving order', () => {
  const ctx = setup({ config: { pressureDecayMs: 1e9 } });
  ctx.scheduler.reportJank(900, 800);
  ctx.scheduler.reportJank(900, 800);
  ctx.scheduler.reportJank(900, 800);
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 30);
  // Idle quiet window = 300 ms at full stress.
  ctx.clock.advance(299);
  assert.equal(ctx.mux.received.length, 0);
  ctx.clock.advance(1);
  assert.equal(ctx.mux.received.length, 30, 'idle release delivers all queued chunks in one batch');
  assert.deepEqual(deliveredIndices(ctx), Array.from({ length: 30 }, (_, i) => i));
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.flushesByReason.idle, 1);
  assertQueueInvariant(ctx);
});

test('observed long animation frame raises pressure and automatically batches idle streaming', () => {
  const ctx = setup({ nodes: 1000 });
  const first = chunk('follow-1', 0);
  ctx.mux.receive(ctx.mux.socket, first);
  assert.equal(ctx.mux.received.length, 1, 'calm initial chunk is live');
  FakePerformanceObserver.fire('long-animation-frame', [{
    duration: 480,
    blockingDuration: 410,
    startTime: ctx.clock.t,
    styleAndLayoutStart: ctx.clock.t + 60
  }]);
  let snap = ctx.scheduler.snapshot();
  assert.ok(snap.stress > 0.45, 'jank raises effective stress');
  assert.ok(snap.batchMs > 0);
  assert.ok(snap.jankEvents >= 1 && snap.longTaskCount >= 1);
  assert.ok(snap.longTaskMaxMs >= 480);
  ctx.mux.receive(ctx.mux.socket, chunk('follow-1', 1));
  ctx.mux.receive(ctx.mux.socket, chunk('follow-1', 2));
  assert.equal(ctx.mux.received.length, 1, 'idle chunks are coalesced after jank');
  snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 2);
  ctx.clock.advance(snap.batchMs + 1);
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2]);
  assert.equal(ctx.scheduler.snapshot().flushesByReason.batch, 1);
});

test('large DOM applies proactive size bias and batches even without measured jank', () => {
  const ctx = setup({ nodes: 18000 });
  const snap = ctx.scheduler.snapshot();
  assert.ok(snap.sizeBias > 0.25);
  assert.equal(snap.mode, 'guarded');
  assert.ok(snap.batchMs > 30);
  ctx.mux.receive(ctx.mux.socket, chunk('follow-1', 0));
  assert.equal(ctx.mux.received.length, 0);
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 1);
  ctx.clock.advance(snap.batchMs + 1);
  assert.deepEqual(deliveredIndices(ctx), [0]);
});

test('queue caps flush the old batch before accepting the overflowing frame', () => {
  const ctx = setup({ config: { maxFrames: 4, maxBytes: 10_000_000, quietMinMs: 2000, maxHoldMinMs: 5000 } });
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 15);
  assert.ok(ctx.mux.received.length >= 10, 'cap flushes older chunks during enqueue');
  const snap = ctx.scheduler.snapshot();
  assert.ok(snap.queueCaps >= 3);
  assert.ok(snap.maxQueueFrames <= 4);
  assertQueueInvariant(ctx);
  ctx.scheduler.flush('test');
  assert.deepEqual(deliveredIndices(ctx), Array.from({ length: 15 }, (_, i) => i));
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 0);
});

test('byte cap and oversized frame preserve order and bounded queue', () => {
  const rawSize = new TextEncoder().encode(chunk('follow-1', 0)).byteLength;
  const ctx = setup({ config: { maxFrames: 100, maxBytes: Math.floor(rawSize * 2.5), quietMinMs: 2000, maxHoldMinMs: 5000 } });
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 4);
  const snap = ctx.scheduler.snapshot();
  assert.ok(snap.queueCaps >= 1);
  assert.ok(snap.maxQueueBytes <= Math.floor(rawSize * 2.5));
  ctx.scheduler.flush('test');
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2, 3]);

  const tiny = setup({ config: { maxBytes: rawSize - 10, quietMinMs: 2000, maxHoldMinMs: 5000 } });
  tiny.win.dispatch('keydown');
  sendChunks(tiny, 2);
  assert.equal(tiny.mux.received.length, 2, 'an oversized single frame passes straight through');
  assert.equal(tiny.scheduler.snapshot().oversizedFrames, 2);
  assert.equal(tiny.scheduler.snapshot().queuedFrames, 0);
});

test('non-follow streams, malformed JSON, snapshots and assistant start/end are barriers', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  ctx.mux.send(ctx.mux.socket, { type: 'open', streamId: 'control-1', endpoint: 'session/control' });
  const controlChunk = chunk('control-1', 0);
  ctx.mux.receive(ctx.mux.socket, controlChunk);
  assert.equal(ctx.mux.received.length, 1);
  assert.equal(ctx.mux.received[0], controlChunk, 'known non-follow stream never deferred');

  sendChunks(ctx, 2);
  assert.equal(ctx.mux.received.length, 1);
  const malformed = '{"assistant-stream":';
  ctx.mux.receive(ctx.mux.socket, malformed);
  assert.equal(ctx.mux.received.length, 4);
  assert.equal(ctx.mux.received[3], malformed, 'malformed frames reach original receiver unchanged');
  assert.equal(ctx.scheduler.snapshot().malformedFrames, 1);

  sendChunks(ctx, 1, 2);
  const start = JSON.stringify({ type: 'item', streamId: 'follow-1', value: { type: 'assistant-stream', frame: { type: 'start', attemptId: 'attempt-a', revision: 3, index: 0 } } });
  ctx.mux.receive(ctx.mux.socket, start);
  assert.equal(ctx.mux.received[4], chunk('follow-1', 2));
  assert.equal(ctx.mux.received[5], start);

  sendChunks(ctx, 1, 3);
  const hugeSnapshot = JSON.stringify({ type: 'item', streamId: 'follow-1', value: { type: 'snapshot', records: [] } });
  ctx.mux.receive(ctx.mux.socket, hugeSnapshot);
  assert.equal(ctx.mux.received[6], chunk('follow-1', 3));
  assert.equal(ctx.mux.received[7], hugeSnapshot);
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 0);
});

test('programmatic scroll does not keep the scheduler active without user scroll intent', () => {
  const ctx = setup();
  ctx.doc.dispatch('scroll');
  assert.equal(ctx.scheduler.snapshot().active, false);
  ctx.win.dispatch('wheel');
  assert.equal(ctx.scheduler.snapshot().active, true);
  ctx.doc.dispatch('scroll');
  assert.equal(ctx.scheduler.snapshot().active, true);
  // Hover pointer moves with no buttons are ignored.
  ctx.clock.advance(101);
  assert.equal(ctx.scheduler.snapshot().active, false);
  ctx.win.dispatch('pointermove', { pointerType: 'mouse', buttons: 0 });
  assert.equal(ctx.scheduler.snapshot().active, false);
  ctx.win.dispatch('pointermove', { pointerType: 'mouse', buttons: 1 });
  assert.equal(ctx.scheduler.snapshot().active, true);
});

test('hidden document and pagehide flush immediately; generation change flushes and clears routes', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  sendChunks(ctx, 3);
  ctx.doc.visibilityState = 'hidden';
  ctx.doc.dispatch('visibilitychange');
  assert.deepEqual(deliveredIndices(ctx), [0, 1, 2]);
  assert.equal(ctx.scheduler.snapshot().flushesByReason.hidden, 1);
  assert.equal(ctx.scheduler.snapshot().active, false);
  ctx.doc.visibilityState = 'visible';

  const generation = {
    listeners: [],
    subscribe(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter(x => x !== fn); }; }
  };
  const gctx = setup({ generation });
  gctx.win.dispatch('keydown');
  sendChunks(gctx, 2);
  assert.equal(gctx.mux.received.length, 0);
  generation.listeners.forEach(fn => fn());
  assert.deepEqual(deliveredIndices(gctx), [0, 1]);
  assert.equal(gctx.scheduler.snapshot().flushesByReason.generation, 1);
});

test('dispose flushes pending frames, restores original methods, listeners and observers', () => {
  for (const ownMethods of [true, false]) {
    const ctx = setup({ ownMethods });
    assert.notEqual(ctx.mux.receive, ctx.origReceive);
    assert.notEqual(ctx.mux.send, ctx.origSend);
    assert.ok(ctx.winListeners > 0 && ctx.docListeners > 0);
    assert.ok(FakePerformanceObserver.active.length >= 1);
    ctx.win.dispatch('keydown');
    sendChunks(ctx, 3);
    assert.equal(ctx.mux.received.length, 0);
    ctx.scheduler.dispose();
    assert.deepEqual(deliveredIndices(ctx), [0, 1, 2], 'dispose drains queue in order');
    assert.equal(ctx.mux.receive, ctx.origReceive);
    assert.equal(ctx.mux.send, ctx.origSend);
    assert.equal(ctx.win.totalListeners(), 0);
    assert.equal(ctx.doc.totalListeners(), 0);
    for (const observer of FakePerformanceObserver.active) assert.equal(observer.disconnected, true);
    const snap = ctx.scheduler.snapshot();
    assert.equal(snap.installed, false);
    assert.equal(snap.enabled, false);
    assert.equal(snap.queuedFrames, 0);
    assert.equal(snap.deferredFrames, 3);
    assert.equal(snap.flushedFrames, 3);
    // A direct post-dispose frame uses the restored receiver only.
    ctx.mux.receive(ctx.mux.socket, chunk('follow-1', 4));
    assert.equal(ctx.mux.received.length, 4);
    assert.equal(ctx.scheduler.snapshot().framesIn, snap.framesIn, 'wrapper is no longer in the path');
  }
});

test('input event timing feedback raises pressure only for slow observed events', () => {
  const ctx = setup();
  const before = ctx.scheduler.snapshot();
  FakePerformanceObserver.fire('event', [{ duration: 32, name: 'keydown' }]);
  const afterFast = ctx.scheduler.snapshot();
  assert.equal(afterFast.inputEvents, before.inputEvents + 1);
  assert.equal(afterFast.slowInputEvents, before.slowInputEvents);
  FakePerformanceObserver.fire('event', [{ duration: 210, name: 'keydown' }]);
  const afterSlow = ctx.scheduler.snapshot();
  assert.equal(afterSlow.slowInputEvents, 1);
  assert.ok(afterSlow.inputMaxDurationMs >= 210);
  assert.ok(afterSlow.stress > afterFast.stress);
});
