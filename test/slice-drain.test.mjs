// Prototype regression tests for bounded rAF-sliced draining and hot-path trims.
// Loads the exact prototype client.js in a VM, same technique as the upstream suite.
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
  console, setTimeout, clearTimeout, TextEncoder,
  window: { __ModuleLoader__: { load(def) { factory = def.factory; } } }
};
vm.runInNewContext(source, sandbox, { filename: 'client.js' });
const ReactStub = {
  createElement() { return null; },
  useState() { return [null, () => {}]; },
  useEffect() {}, useRef() { return { current: null }; }, memo(x) { return x; }
};
const adaptive = factory((id) => {
  if (id === 'react') return ReactStub;
  throw new Error('unexpected require: ' + id);
}).__adaptive;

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
      if (++guard > 200000) throw new Error('timer loop');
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
    this.listeners.set(type, list.filter((entry) => entry.fn !== fn));
  }
  dispatch(type, event = {}) {
    event.type = type;
    for (const entry of [...(this.listeners.get(type) || [])]) entry.fn(event);
  }
  totalListeners() {
    let n = 0;
    for (const list of this.listeners.values()) n += list.length;
    return n;
  }
}
class FakePerformanceObserver {
  constructor(callback) { this.callback = callback; this.options = null; }
  observe(options) { this.options = options; }
  disconnect() {}
}

function makeMux() {
  return {
    socket: { id: 1 },
    received: [],
    receive(socket, data) { if (socket !== this.socket) return; this.received.push(data); },
    send() {}
  };
}
function chunk(streamId, index, text) {
  return JSON.stringify({
    type: 'item', streamId,
    value: {
      type: 'assistant-stream',
      frame: { type: 'chunk', attemptId: 'attempt-a', revision: index, index, time: index, chunk: { type: 'text-delta', text: text === undefined ? 'token-' + index : text } }
    }
  });
}
function barrierEvent(seq = 1) {
  return JSON.stringify({ type: 'item', streamId: 'follow-1', value: { type: 'event', event: { type: 'tool/result', seq, time: seq, data: {} } } });
}
function indices(received) {
  return received
    .map((raw) => JSON.parse(raw))
    .filter((o) => o && o.value && o.value.type === 'assistant-stream' && o.value.frame && o.value.frame.type === 'chunk')
    .map((o) => o.value.frame.index);
}

function setup(options = {}) {
  const clock = new FakeClock();
  const win = new FakeTarget();
  const doc = new FakeTarget();
  doc.visibilityState = 'visible';
  let nodeQueries = 0;
  doc.getElementsByTagName = () => { nodeQueries += 1; return { length: 18000 }; };
  const mux = makeMux();
  const origReceive = mux.receive;
  let inHandlerCount = 0;
  let maxPerReceive = 0;
  mux.receive = function (socket, data) {
    if (socket !== this.socket) return;
    this.received.push(data);
    inHandlerCount += 1;
    // When the scheduler drains synchronously inside a wrappedReceive call the
    // counter would spike; observed separately in the cap test.
    void maxPerReceive;
  };
  const config = Object.assign({
    quietMinMs: 100, quietMaxMs: 300,
    maxHoldMinMs: 600, maxHoldMaxMs: 2000,
    batchMaxMs: 200, drainGapMinMs: 20, drainGapMaxMs: 120,
    sliceThresholdFrames: 48, sliceThresholdBytes: 65536,
    sliceMaxFrames: 16, sliceMinFrames: 4, sliceBudgetMs: 6,
    sizeSampleMs: 15000
  }, options.config || {});
  const scheduler = adaptive.createScheduler({
    mux, config,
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
  const initialNodeQueries = nodeQueries;
  return { clock, win, doc, mux, scheduler, origReceive, get nodeQueries() { return nodeQueries; }, initialNodeQueries };
}

function send(ctx, count, start = 0, streamId = 'follow-1') {
  for (let i = 0; i < count; i += 1) ctx.mux.receive(ctx.mux.socket, chunk(streamId, start + i));
}
function assertInvariant(ctx) {
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.deferredFrames, snap.flushedFrames + snap.queuedFrames, 'strict FIFO accounting');
  assert.ok(snap.queuedFrames <= snap.maxQueueFrames);
}

test('large idle backlog drains in bounded rAF slices without loss or reordering', () => {
  const ctx = setup({ config: { maxFrames: 512 } });
  ctx.win.dispatch('keydown');
  send(ctx, 200);
  assert.equal(ctx.mux.received.length, 0, 'held while active');
  // The 18k-node fixture biases stress; the idle timer waits quietMs, then the
  // first slice is scheduled on the next rAF (+16 ms).
  const quiet = ctx.scheduler.snapshot().quietMs;
  ctx.clock.advance(quiet);
  assert.equal(ctx.mux.received.length, 0, 'first slice waits for the next frame');
  ctx.clock.advance(16);
  assert.equal(ctx.mux.received.length, 16, 'first rAF slice delivers at most sliceMaxFrames');
  let guard = 0;
  while (ctx.mux.received.length < 200 && guard++ < 100) ctx.clock.advance(16);
  assert.equal(ctx.mux.received.length, 200);
  assert.deepEqual(indices(ctx.mux.received), Array.from({ length: 200 }, (_, i) => i));
  const snap = ctx.scheduler.snapshot();
  assert.ok(snap.slices >= Math.ceil(200 / 16), 'multiple bounded slices were used');
  assert.ok(snap.maxSliceFrames <= 16, 'no slice exceeded the frame budget');
  assert.equal(snap.queuedFrames, 0);
  assert.equal(ctx.scheduler._state.rafId, null, 'monitor rAF stopped after drain');
  assertInvariant(ctx);
});

test('queue cap during a large backlog never synchronously dumps the whole queue', () => {
  const ctx = setup({ config: { maxFrames: 64, quietMinMs: 5000, maxHoldMinMs: 5000 } });
  ctx.win.dispatch('keydown');
  send(ctx, 100);
  assert.equal(ctx.mux.received.length, 0, 'cap triggered a sliced drain instead of a sync flushAll');
  let snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 100, 'frames stay queued in order pending rAF slices');
  assert.ok(snap.queueCaps >= 1);
  assert.ok(snap.queuedFrames <= 128, 'hard 2x cap bounds memory');
  for (let i = 0; i < 40 && ctx.mux.received.length < 100; i += 1) ctx.clock.advance(16);
  assert.equal(ctx.mux.received.length, 100);
  assert.deepEqual(indices(ctx.mux.received), Array.from({ length: 100 }, (_, i) => i));
  snap = ctx.scheduler.snapshot();
  assert.ok(snap.maxSliceFrames <= 16);
  assert.equal(snap.queuedFrames, 0);
  assertInvariant(ctx);
});

test('barrier during an active sliced drain flushes the remaining queue synchronously first', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  send(ctx, 120);
  const quiet = ctx.scheduler.snapshot().quietMs;
  ctx.clock.advance(quiet); // idle fires, schedules first slice on next rAF
  assert.equal(ctx.mux.received.length, 0, 'slice is rAF-aligned, not synchronous');
  ctx.clock.advance(16);
  assert.equal(ctx.mux.received.length, 16);
  const barrier = barrierEvent(77);
  ctx.mux.receive(ctx.mux.socket, barrier);
  assert.equal(ctx.mux.received.length, 121, 'all 120 chunks plus barrier delivered');
  assert.equal(ctx.mux.received[120], barrier, 'barrier delivered last, byte-for-byte');
  assert.deepEqual(indices(ctx.mux.received), Array.from({ length: 120 }, (_, i) => i));
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 0);
  assertInvariant(ctx);
});

test('monitor rAF stops as soon as pending queue empties even while user stays active', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  send(ctx, 3);
  ctx.clock.advance(16);
  assert.notEqual(ctx.scheduler._state.rafId, null, 'monitor active while frames are deferred');
  ctx.scheduler.flush('manual');
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 0);
  assert.equal(ctx.scheduler._state.rafId, null, 'no idle 60fps monitor just because user is active');
  assert.equal(ctx.scheduler.snapshot().active, true);
});

test('DOM size sampling is throttled to sizeSampleMs instead of every ~1.6 s', () => {
  const ctx = setup({ config: { sizeSampleMs: 15000 } });
  assert.equal(ctx.nodeQueries, ctx.initialNodeQueries, 'install sampled once');
  // Stay active and stream for 10 s with 100 ms activity ticks.
  for (let i = 0; i < 100; i += 1) {
    ctx.win.dispatch('keydown');
    send(ctx, 1, i);
    ctx.clock.advance(100);
  }
  assert.equal(ctx.nodeQueries, ctx.initialNodeQueries, 'no full-DOM count during the first 10 s');
  for (let i = 100; i < 170; i += 1) {
    ctx.win.dispatch('keydown');
    send(ctx, 1, i);
    ctx.clock.advance(100);
  }
  assert.ok(ctx.nodeQueries >= ctx.initialNodeQueries + 1, 'resampled after the 15 s window');
  assert.ok(ctx.nodeQueries <= ctx.initialNodeQueries + 3, 'bounded number of full-DOM counts');
});

// ---------------------------------------------------------------------------
// Phase3 regression tests: streamId extractor fail-closed ordering, UTF-8 byte
// accounting, and byte hard cap during a pending sliced drain.
// ---------------------------------------------------------------------------

test('streamId extractor trusts only known top-level item/end/error prefix; everything else is null', () => {
  const extract = adaptive.extractStreamId;
  assert.equal(typeof extract, 'function', 'extractStreamId test hook exported');
  assert.equal(extract('{"type":"item","streamId":"follow-1","value":{}}'), 'follow-1');
  assert.equal(extract('{"type":"end","streamId":"s-2"}'), 's-2');
  assert.equal(extract('{"type":"error","streamId":"s-3","code":"x"}'), 's-3');
  // Reordered envelope: nested streamId appears before the top-level one.
  assert.equal(extract('{"type":"item","value":{"streamId":"wrong"},"streamId":"follow-1"}'), null);
  // No top-level streamId, only a nested one.
  assert.equal(extract('{"type":"snapshot","value":{"streamId":"inner"}}'), null);
  // Payload text carrying a streamId-looking fragment (valid escaped JSON and raw malformed text).
  assert.equal(extract(JSON.stringify({ type: 'item', value: { text: 'prefix "streamId":"inner" payload' } })), null);
  assert.equal(extract('{"type":"item","value":{"text":"see "streamId":"inner"}}'), null);
  // Unknown top-level type, missing closing syntax, empty/overlong ids, leading whitespace.
  assert.equal(extract('{"type":"event","streamId":"follow-1"}'), null);
  assert.equal(extract('{"type":"item","streamId":"follow-1"'), null);
  assert.equal(extract('{"type":"item","streamId":""}'), null);
  assert.equal(extract('{"type":"item","streamId":"' + 'a'.repeat(129) + '"}'), null);
  assert.equal(extract(' {"type":"item","streamId":"follow-1"}'), null);
});

test('normal prefix barrier still routes by streamId and flushes same-stream pending in order', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  send(ctx, 5);
  assert.equal(ctx.mux.received.length, 0, 'chunks held while active');
  const barrier = '{"type":"item","streamId":"follow-1","value":{"type":"event"}}';
  ctx.mux.receive(ctx.mux.socket, barrier);
  assert.equal(ctx.mux.received.length, 6, '5 chunks + barrier delivered');
  assert.deepEqual(indices(ctx.mux.received), [0, 1, 2, 3, 4]);
  assert.equal(ctx.mux.received[5], barrier, 'barrier delivered after same-stream chunks');
  const snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 0);
  assert.equal(snap.barrierFlushes, 1, 'stream-specific barrier flush used');
  assert.equal(snap.flushesByReason.barrier, 1);
  assertInvariant(ctx);
});

test('reordered envelope with nested streamId cannot bypass pending chunks (no orderViolation)', () => {
  const ctx = setup();
  ctx.win.dispatch('keydown');
  send(ctx, 5);
  const barrier = '{"type":"item","value":{"streamId":"wrong"},"streamId":"follow-1"}';
  ctx.mux.receive(ctx.mux.socket, barrier);
  assert.equal(ctx.mux.received.length, 6, 'all pending chunks flushed before barrier');
  assert.deepEqual(indices(ctx.mux.received), [0, 1, 2, 3, 4]);
  assert.equal(ctx.mux.received[5], barrier, 'barrier is last, not first');
  assert.equal(ctx.scheduler.snapshot().queuedFrames, 0, 'no pending left behind');
  assert.equal(ctx.scheduler.snapshot().flushesByReason.barrier, 1, 'conservative flushAll used');
  assertInvariant(ctx);
});

test('nested-only streamId and payload-embedded streamId fragments flush all pending before barrier', () => {
  const cases = [
    '{"type":"snapshot","value":{"streamId":"inner"}}',
    JSON.stringify({ type: 'item', value: { text: 'see "streamId":"inner" inside payload' } }),
    '{"type":"item","value":{"text":"raw "streamId":"inner" fragment"}}'
  ];
  for (const barrier of cases) {
    const ctx = setup();
    ctx.win.dispatch('keydown');
    send(ctx, 5);
    ctx.mux.receive(ctx.mux.socket, barrier);
    assert.equal(ctx.mux.received.length, 6, 'all pending + barrier delivered');
    assert.deepEqual(indices(ctx.mux.received.slice(0, 5)), [0, 1, 2, 3, 4]);
    assert.equal(ctx.mux.received[5], barrier, 'barrier after pending chunks');
    assert.equal(ctx.scheduler.snapshot().queuedFrames, 0);
    assertInvariant(ctx);
  }
});

test('CJK and emoji frames are charged exact UTF-8 bytes so maxBytes oversized path still triggers', () => {
  const encoder = new TextEncoder();
  for (const text of ['汉'.repeat(100), '😀'.repeat(40)]) {
    const raw = chunk('follow-1', 0, text);
    const utf8Bytes = encoder.encode(raw).byteLength;
    assert.ok(utf8Bytes > raw.length, 'fixture really undercounts with UTF-16 length');
    const ctx = setup({ config: { maxBytes: raw.length + 10, quietMinMs: 2000, maxHoldMinMs: 5000 } });
    ctx.win.dispatch('keydown');
    ctx.mux.receive(ctx.mux.socket, raw);
    const snap = ctx.scheduler.snapshot();
    assert.equal(snap.oversizedFrames, 1, 'raw.length <= maxBytes but UTF-8 bytes > maxBytes => oversized');
    assert.equal(snap.deferredFrames, 0, 'not queued');
    assert.equal(snap.passthroughFrames, 1, 'passed straight through');
    assert.equal(snap.queuedFrames, 0);
    assert.equal(snap.queuedBytes, 0);
    assert.equal(ctx.mux.received[0], raw, 'original raw delivered unchanged');
  }
  // Control: an ASCII frame exactly at maxBytes is still allowed to queue.
  const asciiRaw = chunk('follow-1', 1, 'ascii');
  const asciiCtx = setup({ config: { maxBytes: encoder.encode(asciiRaw).byteLength, quietMinMs: 2000, maxHoldMinMs: 5000 } });
  asciiCtx.win.dispatch('keydown');
  asciiCtx.mux.receive(asciiCtx.mux.socket, asciiRaw);
  const asciiSnap = asciiCtx.scheduler.snapshot();
  assert.equal(asciiSnap.oversizedFrames, 0);
  assert.equal(asciiSnap.deferredFrames, 1);
  assert.equal(asciiSnap.queuedBytes, encoder.encode(asciiRaw).byteLength);
});

test('pending sliced drain enforces byte hard cap synchronously and preserves FIFO order', () => {
  const encoder = new TextEncoder();
  const frames = Array.from({ length: 100 }, (_, i) => chunk('follow-1', i, 'x'.repeat(400)));
  const frameBytes = encoder.encode(frames[0]).byteLength;
  const maxBytes = 20000;
  assert.ok(frameBytes < maxBytes && frameBytes * 34 > maxBytes && frameBytes * 68 > maxBytes * 2);
  const ctx = setup({
    config: {
      maxBytes,
      maxFrames: 128,
      sliceThresholdFrames: 16,
      sliceThresholdBytes: 65536,
      sliceMaxFrames: 8,
      sliceMinFrames: 2,
      quietMinMs: 100,
      quietMaxMs: 100,
      maxHoldMinMs: 5000,
      maxHoldMaxMs: 5000
    }
  });
  ctx.win.dispatch('keydown');
  for (let i = 0; i < frames.length; i += 1) ctx.mux.receive(ctx.mux.socket, frames[i]);
  let snap = ctx.scheduler.snapshot();
  assert.ok(snap.queueCaps >= 1, 'regular byte cap was hit during enqueue');
  assert.ok(snap.flushesByReason['cap-hard'] >= 1, 'byte hard cap forced a synchronous flushAll');
  assert.ok(ctx.mux.received.length > 0, 'older frames were flushed synchronously to bound memory');
  assert.ok(snap.queuedBytes <= maxBytes * 2, 'queued bytes stay within 2x maxBytes hard cap');
  assert.ok(snap.queuedFrames < frames.length, 'not everything stayed queued');
  // Drain whatever remains through the normal idle -> rAF slice path.
  ctx.clock.advance(100);
  for (let i = 0; i < 100 && ctx.scheduler.snapshot().queuedFrames > 0; i += 1) ctx.clock.advance(16);
  assert.equal(ctx.mux.received.length, frames.length, 'all frames delivered');
  assert.deepEqual(indices(ctx.mux.received), Array.from({ length: frames.length }, (_, i) => i), 'strict FIFO order');
  snap = ctx.scheduler.snapshot();
  assert.equal(snap.queuedFrames, 0);
  assert.ok(snap.maxSliceFrames <= 8);
  assertInvariant(ctx);
});
