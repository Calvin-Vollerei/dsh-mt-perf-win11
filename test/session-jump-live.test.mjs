// Regression tests for sessionctrl windowed jump while a session is live.
// Loads the real shipped bundle in a vm, exports the real Session class through
// a test-only export, and fakes only the gateway transport (RemoteJournalStream
// + remote.session.events): real Session, SessionEventStream,
// ClientAssistantStream and MutableSessionEventSource are all exercised.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(HERE, '..', 'lib', 'core-bundles', 'sessionctrl.client.js');

function loadRealSession() {
  const source = fs.readFileSync(BUNDLE, 'utf8');
  assert.ok(source.includes('var Session=class{'), 'bundle carries the Session class');
  const instrumented = source.replace('var Session=class{', 'var Session=exports.__TestSession=class{');
  assert.notEqual(instrumented, source, 'test export injected');

  class RemoteJournalStream {
    constructor(remote, options) {
      this.remote = remote;
      this.options = options;
      this.initialRequest = undefined;
      this.firstCursor = undefined;
      this.resumeCursor = undefined;
      this.opened = false;
      this.disposed = false;
      this.signal = { aborted: false, throwIfAborted() {}, addEventListener() {}, removeEventListener() {} };
    }
    async open(request) {
      this.initialRequest = request;
      this.remote.__attach(this, request);
      this.opened = true;
    }
    async prepend(request) {
      if (!this.opened || this.disposed) throw new Error('journal not open');
      const page = await this.readPage(request, this.resumeCursor, this.signal);
      const entries = this.options.entries(page);
      const before = this.firstCursor;
      const accepted = before === undefined ? [...entries] : entries.filter(e => this.options.first(e) < before);
      const tail = accepted.at(-1);
      if (tail !== undefined && before !== undefined && !this.options.follows(this.options.last(tail), before)) {
        this.options.publish({ type: 'prepend', page, entries: [], hasMore: false });
        throw new Error('journal history page is discontinuous');
      }
      const first = accepted[0];
      if (first !== undefined) this.firstCursor = this.options.first(first);
      this.options.publish({ type: 'prepend', page, entries: accepted, hasMore: this.options.hasMore(page) });
    }
    releaseBefore(cursor) { this.firstCursor = cursor; }
    restart() { this.remote.__restart(this); }
    async dispose() {
      this.disposed = true;
      if (this.remote.journal === this) this.remote.journal = null;
    }
  }
  class RemoteSnapshotStream {}
  class RemoteStreamCarrierError extends Error {}
  class RemoteError extends Error {}
  const gateway = {
    RemoteJournalStream,
    RemoteSnapshotStream,
    RemoteStreamCarrierError,
    RemoteError,
    isRemoteFailure: () => false,
  };
  const cordis = { Context: class {} };
  const store = {
    notifySubscribers(listeners) { for (const listener of [...listeners]) listener(); },
    createSnapshotStore: () => ({}),
  };
  const module = { exports: {} };
  let def = null;
  const context = vm.createContext({
    window: { __ModuleLoader__: { load(d) { def = d; } } },
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    crypto: globalThis.crypto,
    Intl,
    Map,
    Set,
    Symbol,
    Object,
    Array,
    Error,
    TypeError,
    Promise,
    URL,
  });
  vm.runInContext(instrumented, context, { filename: 'sessionctrl.client.js' });
  assert.ok(def && typeof def.factory === 'function', 'module loader captured bundle');
  module.exports = def.factory((id) => {
    if (id === '@deepseek-ai/dsh-api-gateway/client') return gateway;
    if (id === '@deepseek-ai/cordis') return cordis;
    if (id === '@deepseek-ai/dsh-client-store') return store;
    throw new Error('unexpected require ' + id);
  });
  const Session = module.exports.__TestSession;
  assert.equal(typeof Session, 'function', 'Session exported for test');
  return { Session, moduleExports: module.exports };
}

const { Session } = loadRealSession();
const PAGE = 150;
const TOTAL = 1600;

function makeLog(count = TOTAL) {
  const log = [];
  for (let seq = 0; seq < count; seq++) {
    let type; let data = {};
    const mod = seq % 10;
    if (seq === 0) { type = 'session/end-seed'; data = {}; }
    else if (mod === 1) { type = 'turn/start'; data = {}; }
    else if (mod === 2) { type = 'user/message'; data = { role: 'user', source: { kind: 'user', rpcId: 'r' + seq }, content: [] }; }
    else if (mod === 9) { type = 'assistant/message'; data = { message: { role: 'assistant', content: [] }, turn: Math.floor((seq - 1) / 10) + 1, step: 1 }; }
    else if (mod === 0) { type = 'step/end'; data = {}; }
    else { type = 'step/start'; data = {}; }
    const event = { type, seq, time: 1000 + seq, data };
    if (type === 'user/message' || type === 'assistant/message') event.surfaceOp = 'append';
    log.push({ type: 'event', event });
  }
  return log;
}

function makeRemote(log) {
  const remote = {
    journal: null,
    eventsCalls: 0,
    restarts: 0,
    log,
    PAGE,
    __attach(stream, request) {
      this.journal = stream;
      const start = Math.max(0, this.log.length - this.PAGE);
      const tail = this.log.slice(start);
      const hasMore = start > 0;
      const last = tail.length ? tail[tail.length - 1].event.seq : -1;
      stream.resumeCursor = last;
      stream.lastCursor = last;
      stream.firstCursor = tail.length ? tail[0].event.seq : undefined;
      stream.options.publish({
        type: 'replace',
        page: { header: { cwd: '/workspace' }, records: tail, hasMore },
        entries: tail,
        hasMore,
      });
    },
    __restart(stream) {
      this.restarts++;
      this.__attach(stream, stream.initialRequest);
    },
    session: {
      async events(request) {
        remote.eventsCalls++;
        const before = request.beforeSeq;
        const start = Math.max(0, before - remote.PAGE);
        const records = remote.log.slice(start, before);
        return { ok: true, value: { records, hasMore: start > 0 } };
      },
    },
    emitDurable(event) {
      const entry = { type: 'event', event };
      this.log.push(entry);
      assert.ok(this.journal, 'journal attached');
      this.journal.options.publish({ type: 'append', entry });
      return entry;
    },
    emitFrame(frame) {
      assert.ok(this.journal, 'journal attached');
      this.journal.options.publish({ type: 'notification', notification: frame });
    },
  };
  return remote;
}

async function openRunningSession() {
  const log = makeLog();
  const remote = makeRemote(log);
  const session = new Session('session-jump-live', remote, {});
  await session.open();
  session.handleRunning(true);
  assert.equal(session.getSnapshot().openState, 'open');
  assert.equal(session.eventSource.getSnapshot().entries.length, PAGE);
  assert.equal(session.baseSeq, TOTAL - PAGE);
  return { session, remote, log };
}

// A live durable turn/assistant burst after open, as if the user just sent a prompt.
function sendLiveTurn(remote, firstSeq) {
  let seq = firstSeq;
  remote.emitDurable({ type: 'turn/start', seq: seq++, time: 9000 + seq, data: {} });
  remote.emitDurable({ type: 'user/message', seq: seq++, time: 9000 + seq, data: { role: 'user', source: { kind: 'user', rpcId: 'just-sent' }, content: [] }, surfaceOp: 'append' });
  remote.emitDurable({ type: 'step/start', seq: seq++, time: 9000 + seq, data: {} });
  remote.emitDurable({ type: 'assistant/message', seq: seq++, time: 9000 + seq, data: { message: { role: 'assistant', content: [] }, turn: 7, step: 1 }, surfaceOp: 'append' });
  return seq;
}

test('jump to turn 1 while running: visible window stays bounded, live tail is retained, returned to latest intact', async () => {
  const { session, remote } = await openRunningSession();
  let next = sendLiveTurn(remote, TOTAL);
  const tailBeforeJump = session.eventSource.getSnapshot().entries.map(e => e.event.seq);
  assert.equal(tailBeforeJump.length, PAGE + 4);
  assert.ok(tailBeforeJump.includes(TOTAL + 1), 'just-sent user message is visible before jump');

  // Start the windowed jump to seq 1 (first message) while the turn is running.
  const jump = session.loadThrough(1);
  const eventsAtJumpStart = remote.eventsCalls;
  // Live events keep arriving while pages are being fetched (during the jump loop).
  remote.emitDurable({ type: 'step/start', seq: next++, time: 9100, data: {} });
  remote.emitFrame({ type: 'start', attemptId: 'att-live', startedAfterSeq: next - 2, turn: 7, step: 1 });
  remote.emitFrame({ type: 'chunk', attemptId: 'att-live', index: 0, time: 9101, chunk: { text: 'mid-jump output' } });
  await jump;
  assert.ok(remote.eventsCalls > eventsAtJumpStart, 'jump fetched older pages');

  const visible = session.eventSource.getSnapshot().entries;
  const visibleSeqs = visible.map(e => e.event.seq);
  assert.equal(visible.length, 500, 'early window keeps the 500-event minimum slice');
  assert.equal(visibleSeqs[0], 1);
  assert.equal(visibleSeqs[visible.length - 1], 500);
  assert.ok(visible.length <= 1250, 'window stays bounded (<= 1200 + boundary tolerance)');
  assert.ok(!visibleSeqs.includes(TOTAL + 1), 'tail is detached from the early view');
  const snap = session.getSnapshot();
  assert.equal(snap.hasMore, true);
  assert.equal(snap.liveDetached, true);

  // Mid-jump events were captured into the retained live tail, not dropped.
  let tail = session.liveTail.entries;
  assert.ok(tail.some(e => e.type === 'event' && e.event.seq === next - 1), 'durable event during paging retained');
  assert.ok(tail.some(e => e.type === 'transient' && e.event.type === 'assistant/live-chunk'), 'transient chunk during paging retained');

  // More live events after the jump (still detached): visible early slice unchanged,
  // the retained tail keeps receiving durable + streaming entries.
  remote.emitDurable({ type: 'step/start', seq: next++, time: 9200, data: {} });
  remote.emitFrame({ type: 'chunk', attemptId: 'att-live', index: 1, time: 9201, chunk: { text: 'post-jump output' } });
  const midAssistant = next++;
  remote.emitDurable({ type: 'assistant/message', seq: midAssistant, time: 9202, data: { message: { role: 'assistant', content: [] }, turn: 7, step: 1 }, surfaceOp: 'append' });
  remote.emitFrame({ type: 'end', attemptId: 'att-live', index: 2, outcome: { kind: 'completed', seq: midAssistant, eventType: 'assistant/message' } });
  remote.emitDurable({ type: 'step/end', seq: next++, time: 9203, data: { turn: 7, step: 1 } });
  const visibleAfter = session.eventSource.getSnapshot().entries;
  assert.deepEqual(visibleAfter.map(e => e.event.seq), visibleSeqs, 'detached early window is not polluted by live tail entries');
  tail = session.liveTail.entries;
  const tailDurable = tail.filter(e => e.type === 'event').map(e => e.event.seq);
  for (const seq of [next - 4, next - 3, next - 2, next - 1]) assert.ok(tailDurable.includes(seq), 'live durable seq retained: ' + seq);
  assert.ok(!tail.some(e => e.type === 'transient' && e.event.data.attemptId === 'att-live'), 'streaming transient settled into durable message in the retained tail');
  assert.ok(session.liveTail.entries.length < 200, 'retained tail stays a bounded tail page, not full history');

  // bufferOlder on the detached early window must not disturb the retained tail.
  session.bufferOlder();
  assert.equal(session.getSnapshot().liveDetached, true);
  assert.ok(session.eventSource.getSnapshot().entries.length < 500, 'bufferOlder still trims the detached early window');
  assert.ok(session.liveTail.entries.some(e => e.type === 'event' && e.event.seq === next - 1), 'bufferOlder keeps retained live tail');

  // Returning to the newest turn reattaches the retained tail without refetch/resync.
  const callsBeforeReturn = remote.eventsCalls;
  const restartsBeforeReturn = remote.restarts;
  await session.loadThrough(TOTAL);
  assert.equal(remote.eventsCalls, callsBeforeReturn, 'reattach uses the retained tail, no RPC');
  assert.equal(remote.restarts, restartsBeforeReturn, 'reattach does not resync');
  const back = session.eventSource.getSnapshot().entries;
  const backSeqs = back.map(e => e.event.seq);
  assert.equal(session.getSnapshot().liveDetached, false);
  assert.equal(session.getSnapshot().hasMore, true);
  assert.equal(backSeqs[0], TOTAL - PAGE);
  assert.equal(backSeqs.at(-1), next - 1);
  assert.equal(backSeqs.length, PAGE + (next - TOTAL));
  for (let i = 1; i < backSeqs.length; i++) assert.equal(backSeqs[i], backSeqs[i - 1] + 1, 'tail window is contiguous');
  assert.ok(backSeqs.includes(TOTAL + 1), 'just-sent user message is back in the window');
  assert.ok(backSeqs.includes(midAssistant), 'streamed assistant message is back');

  // New live events after return append directly to the visible tail.
  remote.emitDurable({ type: 'step/start', seq: next++, time: 9300, data: {} });
  assert.equal(session.eventSource.getSnapshot().entries.at(-1).event.seq, next - 1);

  // The stream cursor was restored to the tail start: loadOlder pages normally again.
  await session.loadOlder();
  const older = session.eventSource.getSnapshot().entries;
  assert.equal(older[0].event.seq, TOTAL - 2 * PAGE, 'loadOlder after reattach fetches the page before the tail');
  assert.equal(older.length, 2 * PAGE + (next - TOTAL));
  assert.equal(session.baseSeq, TOTAL - 2 * PAGE);
});

test('sending a new user message while detached automatically brings back the live tail', async () => {
  const { session, remote } = await openRunningSession();
  let next = sendLiveTurn(remote, TOTAL);
  await session.loadThrough(1);
  assert.equal(session.getSnapshot().liveDetached, true);
  const early = session.eventSource.getSnapshot().entries.map(e => e.event.seq);
  assert.equal(early.length, 500);

  // User sends a new message while viewing turn 1 -> the new durable user/message returns to the tail.
  remote.emitDurable({ type: 'user/message', seq: next++, time: 9500, data: { role: 'user', source: { kind: 'user', rpcId: 'second-send' }, content: [] }, surfaceOp: 'append' });
  let entries = session.eventSource.getSnapshot().entries;
  let snap = session.getSnapshot();
  assert.equal(snap.liveDetached, false, 'new user message reattaches the tail');
  assert.equal(entries[0].event.seq, TOTAL - PAGE);
  assert.equal(entries.at(-1).event.seq, next - 1);
  assert.ok(entries.some(e => e.type === 'event' && e.event.seq === next - 1), 'new user message is visible');
  assert.ok(entries.some(e => e.type === 'event' && e.event.seq === TOTAL + 1), 'previous live messages were not lost');

  // The running turn's output continues to land in the visible window.
  remote.emitFrame({ type: 'start', attemptId: 'att-after-return', startedAfterSeq: next - 1, turn: 9, step: 1 });
  remote.emitFrame({ type: 'chunk', attemptId: 'att-after-return', index: 0, time: 9501, chunk: { text: 'live reply' } });
  entries = session.eventSource.getSnapshot().entries;
  assert.equal(entries.at(-1).type, 'transient');
  assert.equal(entries.at(-1).event.type, 'assistant/live-chunk');
  assert.equal(entries.at(-1).event.data.chunk.text, 'live reply');
  const assistantSeq = next++;
  remote.emitDurable({ type: 'assistant/message', seq: assistantSeq, time: 9502, data: { message: { role: 'assistant', content: [] }, turn: 9, step: 1 }, surfaceOp: 'append' });
  remote.emitFrame({ type: 'end', attemptId: 'att-after-return', index: 1, outcome: { kind: 'completed', seq: assistantSeq, eventType: 'assistant/message' } });
  remote.emitDurable({ type: 'step/end', seq: next++, time: 9503, data: { turn: 9, step: 1 } });
  entries = session.eventSource.getSnapshot().entries;
  assert.ok(entries.some(e => e.type === 'event' && e.event.seq === assistantSeq), 'assistant output is visible after auto-return');
  assert.ok(!entries.some(e => e.type === 'transient'), 'transient chunks retired after step/end');
});

test('detached jump does not corrupt a later forward jump to a middle turn (resync path)', async () => {
  const { session, remote } = await openRunningSession();
  let next = sendLiveTurn(remote, TOTAL);
  await session.loadThrough(1);
  assert.equal(session.getSnapshot().liveDetached, true);
  const midTarget = 801; // middle turn, beyond the early window but far before the retained tail
  await session.loadThrough(midTarget);
  const entries = session.eventSource.getSnapshot().entries;
  assert.equal(entries[0].event.seq, midTarget, 'middle turn window starts at target');
  assert.ok(entries.length <= 1250 && entries.length >= 500, 'middle window stays bounded');
  assert.equal(session.getSnapshot().liveDetached, true, 'middle historical window still retains live tail');
  assert.ok(session.liveTail.entries.some(e => e.type === 'event' && e.event.seq === next - 1), 'live tail survived the resync+page jump');
  // Returning to the newest turn again reattaches the tail.
  await session.loadThrough(TOTAL);
  assert.equal(session.getSnapshot().liveDetached, false);
  const back = session.eventSource.getSnapshot().entries.map(e => e.event.seq);
  assert.ok(back.includes(TOTAL + 1));
  assert.equal(back.at(-1), next - 1);
});
