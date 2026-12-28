// Regression tests for conversation P2-5: BoundConversation.publish keeps the
// 3-frame requestAnimationFrame batching, but an 80ms setTimeout fallback flushes
// the settled snapshot when rAF is paused/throttled (minimized/background window).
// Loads the real shipped bundle, extracts the real publish/cancelFrame/flush/
// publishing/currentSnapshot methods, and drives them with a fake scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(HERE, '..', 'lib', 'core-bundles', 'conversation.client.js');
const source = fs.readFileSync(BUNDLE, 'utf8');

function extractClassBody() {
  const start = source.indexOf('publish(publication){');
  const close = source.indexOf('};var UiConversation=class', start);
  assert.ok(start >= 0 && close > start, 'BoundConversation methods found in bundle');
  const body = source.slice(start, close);
  assert.ok(body.includes('cancelFrame(){'));
  assert.ok(body.includes('flush(){this.publishing(()=>this.assembler.flush())}'));
  assert.ok(body.includes('currentSnapshot(){'));
  return body;
}

const BODY = extractClassBody();

function makeScheduler() {
  const rafs = new Map();
  const timers = new Map();
  const delays = [];
  let rafSeq = 0;
  let timerSeq = 0;
  return {
    rafs,
    timers,
    delays,
    raf(cb) { const id = ++rafSeq; rafs.set(id, cb); return id; },
    caf(id) { rafs.delete(id); },
    setTimeout(cb, ms) { const id = ++timerSeq; delays.push(ms); timers.set(id, { cb, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    runRaf() {
      const first = rafs.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      rafs.delete(id);
      cb(16);
      return true;
    },
    runTimers() {
      const list = [...timers.values()];
      timers.clear();
      for (const timer of list) timer.cb();
    },
    takeRafCallback() {
      const first = rafs.entries().next();
      assert.equal(first.done, false, 'a rAF is pending');
      return first.value[1];
    },
    takeTimerCallback() {
      const first = timers.values().next();
      assert.equal(first.done, false, 'a timer is pending');
      return first.value.cb;
    },
  };
}

function makeInstance(sched, override = {}) {
  const rafFn = 'raf' in override ? override.raf : sched.raf;
  const cafFn = 'caf' in override ? override.caf : sched.caf;
  const setTimeoutFn = 'setTimeout' in override ? override.setTimeout : sched.setTimeout;
  const clearTimeoutFn = 'clearTimeout' in override ? override.clearTimeout : sched.clearTimeout;
  class ConversationUpdateError extends Error {}
  const make = new Function(
    'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'ConversationUpdateError',
    `return class{${BODY}};`,
  );
  const BoundConversation = make(rafFn, cafFn, setTimeoutFn, clearTimeoutFn, ConversationUpdateError);
  const inst = new BoundConversation();
  const log = { flush: 0, snapshots: 0, openTurns: 0 };
  inst.assembler = {
    flush() { log.flush += 1; return true; },
    activityTargets() { return new Set(); },
    openTurn() { return 'turn'; },
  };
  inst.viewStore = { marker: 'views' };
  inst.inheritedHidden = false;
  inst.snapshot = { set() { log.snapshots += 1; } };
  inst.openTurn = { set() { log.openTurns += 1; } };
  return { inst, log };
}

test('P2-5: settle-assistant still maps to animation-frame batching; publish carries the timer fallback', () => {
  assert.ok(source.includes('case`settle-assistant`:this.publish((p=>p===`immediate`?`animation-frame`:p)(this.assembler.settleAssistant(window.change.attemptId,window.change.entry)));return'));
  assert.ok(source.includes('revision=-1;frame;frameToken;frameTimer;following=false;folded=false;'));
  assert.ok(BODY.includes('this.frameToken=token;'));
  assert.ok(BODY.includes('this.frameTimer=setTimeout('));
  assert.ok(BODY.includes('const token={};'));
  const delays = [...BODY.matchAll(/this\.frameTimer=setTimeout\([^}]*\},(\d+)\)/g)].map((m) => Number(m[1]));
  assert.equal(delays.length, 1);
  assert.ok(delays[0] >= 60 && delays[0] <= 100, `fallback delay ${delays[0]}ms in 60-100ms bracket`);
});

test('P2-5: paused rAF (minimized/background) -> 80ms timer flushes the settled snapshot once', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched);
  inst.publish('animation-frame');
  assert.equal(sched.rafs.size, 1, 'rAF path still batches');
  assert.equal(sched.timers.size, 1, 'fallback timer armed');
  assert.equal(sched.delays[0], 80);

  // rAF callbacks never run (paused). Timer fires instead.
  const staleRaf = sched.takeRafCallback();
  sched.runTimers();
  assert.equal(log.flush, 1, 'flush happened without any animation frame');
  assert.equal(log.snapshots, 1, 'snapshot published');
  assert.equal(log.openTurns, 1);
  assert.equal(sched.rafs.size, 0, 'pending rAF cancelled');
  assert.equal(sched.timers.size, 0, 'timer cleared');
  assert.equal(inst.frame, undefined);
  assert.equal(inst.frameTimer, undefined);
  assert.equal(inst.frameToken, undefined);

  // A stale callback delivered late must be a no-op (no duplicate flush).
  staleRaf(16);
  assert.equal(log.flush, 1);
  assert.equal(sched.rafs.size, 0);
});

test('P2-5: normal rAF path flushes after exactly 3 frames, clears the timer, and never double-flushes', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched);
  inst.publish('animation-frame');
  assert.equal(sched.runRaf(), true);
  assert.equal(log.flush, 0, 'frame 1 schedules frame 2');
  assert.equal(sched.runRaf(), true);
  assert.equal(log.flush, 0, 'frame 2 schedules frame 3');
  assert.equal(sched.runRaf(), true);
  assert.equal(log.flush, 1, 'frame 3 flushes');
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.timers.size, 0, 'fallback timer cleared on rAF flush');
  assert.equal(inst.frame, undefined);
  assert.equal(inst.frameTimer, undefined);
  assert.equal(inst.frameToken, undefined);
  // Nothing left to fire.
  assert.equal(sched.runTimers(), undefined);
  assert.equal(log.flush, 1);
});

test('P2-5: repeated animation-frame publications while pending share one rAF chain and one timer', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched);
  inst.publish('animation-frame');
  inst.publish('animation-frame');
  inst.publish('animation-frame');
  assert.equal(sched.rafs.size, 1);
  assert.equal(sched.timers.size, 1);
  sched.runTimers();
  assert.equal(log.flush, 1);
  assert.equal(log.snapshots, 1);
});

test('P2-5: immediate publication cancels pending rAF+timer and flushes once; stale rAF callback is ignored', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched);
  inst.publish('animation-frame');
  const staleRaf = sched.takeRafCallback();
  inst.publish('immediate');
  assert.equal(log.flush, 1, 'immediate flushes synchronously');
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.timers.size, 0);
  assert.equal(inst.frame, undefined);
  assert.equal(inst.frameToken, undefined);
  staleRaf(16);
  assert.equal(log.flush, 1);
  assert.equal(sched.rafs.size, 0);
});

test('P2-5: cancelFrame clears both the pending rAF and the timer; a later schedule is unaffected by stale callbacks', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched);
  inst.publish('animation-frame');
  const staleRaf = sched.takeRafCallback();
  const staleTimer = sched.takeTimerCallback();
  inst.cancelFrame();
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.timers.size, 0);
  assert.equal(inst.frame, undefined);
  assert.equal(inst.frameTimer, undefined);
  assert.equal(inst.frameToken, undefined);
  staleRaf(16);
  staleTimer();
  assert.equal(log.flush, 0, 'cancelled schedule never flushes');
  assert.equal(sched.rafs.size, 0);

  // New schedule gets a fresh token.
  inst.publish('animation-frame');
  assert.equal(sched.rafs.size, 1);
  assert.equal(sched.timers.size, 1);
  staleRaf(16);
  staleTimer();
  assert.equal(log.flush, 0);
  assert.equal(sched.runRaf(), true);
  assert.equal(sched.runRaf(), true);
  assert.equal(sched.runRaf(), true);
  assert.equal(log.flush, 1);
  assert.equal(sched.timers.size, 0);
});

test('P2-5: when requestAnimationFrame is unavailable the existing synchronous flush path is preserved', () => {
  const sched = makeScheduler();
  const { inst, log } = makeInstance(sched, { raf: undefined });
  inst.publish('animation-frame');
  assert.equal(log.flush, 1);
  assert.equal(sched.rafs.size, 0);
  assert.equal(sched.timers.size, 0);
});
