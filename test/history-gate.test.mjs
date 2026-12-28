// Regression tests for chat P2-2: HistoryMarkdownGate must render Markdown on
// the FIRST paint for nodes already inside the viewport / 800px prefetch band,
// keep raw-text placeholders + IntersectionObserver for off-screen nodes, and
// activate immediately when the observer reports an intersection (no idle wait).
// Loads the real shipped bundle, extracts the real gate component, and runs it
// against a minimal hook runtime that models layout effects flushing before paint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = path.join(HERE, '..', 'lib', 'core-bundles', 'chat.client.js');
const source = fs.readFileSync(BUNDLE, 'utf8');

function extractGate() {
  const start = source.indexOf('const HISTORY_MARKDOWN_GATE_MIN_CHARS=320;');
  const end = source.indexOf('const AssistantMarkdown=', start);
  assert.ok(start >= 0 && end > start, 'HistoryMarkdownGate definition found in bundle');
  return source.slice(start, end);
}

const GATE_CODE = extractGate();

function createGateRuntime(initial) {
  const MARKDOWN = function MarkdownText() {};
  const state = {
    props: initial.props,
    rect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, ...initial.rect },
    rootRect: initial.rootRect ? { ...initial.rootRect } : null,
    scroller: !!initial.rootRect,
  };
  const observers = [];
  const idleCalls = [];
  const timerCalls = [];
  let hooks = [];
  let cursor = 0;
  let dirty = false;
  let pendingLayout = [];
  let pendingPassive = [];
  let painted = null;

  const scrollEl = { getBoundingClientRect: () => ({ ...state.rootRect }) };
  const hostEl = {
    nodeType: 1,
    getBoundingClientRect: () => ({ ...state.rect }),
    closest(selector) {
      return selector === '[data-conversation-scroll]' && state.scroller ? scrollEl : null;
    },
  };

  function depsChanged(a, b) {
    if (!a || !b || a.length !== b.length) return true;
    for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return true;
    return false;
  }

  function register(kind, fn, deps) {
    const i = cursor++;
    let h = hooks[i];
    if (!h) { h = { kind, mounted: false, deps: undefined, cleanup: undefined }; hooks[i] = h; }
    h.fn = fn;
    h.nextDeps = deps;
    (kind === 'layout' ? pendingLayout : pendingPassive).push(h);
  }

  const react = {
    memo: (fn) => fn,
    useState(init) {
      const i = cursor++;
      let h = hooks[i];
      if (!h) { h = { value: typeof init === 'function' ? init() : init }; hooks[i] = h; }
      const set = (next) => {
        const value = typeof next === 'function' ? next(h.value) : next;
        if (!Object.is(value, h.value)) { h.value = value; dirty = true; }
      };
      return [h.value, set];
    },
    useRef(init) {
      const i = cursor++;
      let h = hooks[i];
      if (!h) { h = { current: init }; hooks[i] = h; }
      return h;
    },
    useEffect(fn, deps) { register('passive', fn, deps); },
    useLayoutEffect(fn, deps) { register('layout', fn, deps); },
  };

  function runEffects(list) {
    for (const h of list) {
      if (h.mounted && !depsChanged(h.deps, h.nextDeps)) continue;
      if (h.mounted && typeof h.cleanup === 'function') h.cleanup();
      h.deps = h.nextDeps;
      h.mounted = true;
      const cleanup = h.fn();
      h.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
    }
  }

  function renderFrame() {
    let guard = 0;
    do {
      dirty = false;
      cursor = 0;
      pendingLayout = [];
      pendingPassive = [];
      const vnode = Component(state.props);
      assert.ok(vnode && typeof vnode === 'object', 'component returned a vnode');
      if (vnode.type === 'div' && vnode.props.ref) vnode.props.ref.current = hostEl;
      painted = vnode;
      runEffects(pendingLayout);
      guard += 1;
      if (guard > 20) throw new Error('render loop did not settle');
    } while (dirty);
    return painted;
  }

  function runPassive() {
    const list = pendingPassive;
    pendingPassive = [];
    runEffects(list);
  }

  function settle() {
    let guard = 0;
    for (;;) {
      const frame = renderFrame();
      runPassive();
      if (!dirty) return frame;
      guard += 1;
      if (guard > 20) throw new Error('passive render loop did not settle');
    }
  }

  class FakeIntersectionObserver {
    constructor(callback, options) {
      this.callback = callback;
      this.options = options;
      this.target = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }

  const context = vm.createContext({
    react,
    react_jsx_runtime: { jsx: (type, props) => ({ type, props: props || {} }) },
    _deepseek_ai_dsh_client_ui_primitives_client: { MarkdownText: MARKDOWN },
    IntersectionObserver: FakeIntersectionObserver,
    requestIdleCallback: (...args) => { idleCalls.push(args); },
    setTimeout: (...args) => { timerCalls.push(args); return timerCalls.length; },
    clearTimeout: () => {},
    window: { innerWidth: 800, innerHeight: 600 },
    document: { documentElement: { clientWidth: 800, clientHeight: 600 } },
    console,
  });
  const Component = vm.runInContext(`(function(){${GATE_CODE};return HistoryMarkdownGate})()`, context);

  function mount() {
    const firstPaint = renderFrame();
    runPassive();
    return firstPaint;
  }

  return {
    MARKDOWN,
    state,
    observers,
    idleCalls,
    timerCalls,
    mount,
    settle,
    setProps(next) { state.props = next; },
    setRect(next) { state.rect = { ...state.rect, ...next }; },
    fireIntersection(entry = { isIntersecting: true, intersectionRatio: 1 }) {
      assert.ok(observers.length > 0, 'an IntersectionObserver was registered');
      observers[observers.length - 1].callback([entry]);
      return settle();
    },
  };
}

const LONG = '# 标题\n\n'.repeat(60) + '尾段 $E=mc^2$';
const PROPS = { text: LONG, streaming: false };

function assertMarkdown(vnode) {
  assert.notEqual(vnode.type, 'div', 'must not paint the raw-text lazy placeholder');
  assert.equal(vnode.props.text, LONG);
  assert.equal(vnode.props['data-markdown-lazy'], undefined);
}

function assertLazy(vnode, text = LONG) {
  assert.equal(vnode.type, 'div');
  assert.equal(vnode.props['data-markdown-lazy'], '');
  assert.equal(vnode.props.children, text);
  assert.equal(vnode.props.style.whiteSpace, 'pre-wrap');
}

test('P2-2: gate is wired to useLayoutEffect and has no 80ms idle wait', () => {
  assert.ok(GATE_CODE.includes('const HISTORY_MARKDOWN_GATE_MARGIN=800;'));
  assert.ok(GATE_CODE.includes('(0,react.useLayoutEffect)(()=>{if(active||!shouldGate)return;'));
  assert.ok(!GATE_CODE.includes('requestIdleCallback(run,{timeout:80})'));
  assert.ok(!GATE_CODE.includes('requestIdleCallback'));
  assert.ok(GATE_CODE.includes('io.disconnect();setActive(true)}'), 'IO hit activates synchronously');
  assert.ok(GATE_CODE.includes('HISTORY_MARKDOWN_GATE_MIN_CHARS'), '320-char threshold preserved');
});

test('P2-2: visible history node is Markdown on the first paint (layout effect, before paint)', () => {
  const rt = createGateRuntime({
    props: PROPS,
    rect: { top: 100, bottom: 180, left: 0, right: 500, width: 500, height: 80 },
    rootRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 },
  });
  const firstPaint = rt.mount();
  assertMarkdown(firstPaint);
  assert.equal(rt.idleCalls.length, 0);
  assert.equal(rt.timerCalls.length, 0);
});

test('P2-2: node inside the 800px prefetch band below/above the scroll root is hydrated synchronously', () => {
  const rootRect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 };
  const below = createGateRuntime({ props: PROPS, rect: { top: 1300, bottom: 1380, left: 0, right: 500, width: 500, height: 80 }, rootRect });
  assertMarkdown(below.mount());
  const above = createGateRuntime({ props: PROPS, rect: { top: -860, bottom: -780, left: 0, right: 500, width: 500, height: 80 }, rootRect });
  assertMarkdown(above.mount());
  // 1px past the 800px band stays gated.
  const beyond = createGateRuntime({ props: PROPS, rect: { top: 1401, bottom: 1481, left: 0, right: 500, width: 500, height: 80 }, rootRect });
  assertLazy(beyond.mount());
  assert.equal(beyond.observers.length, 1);
});

test('P2-2: off-screen node keeps the raw-text placeholder + IntersectionObserver, then activates immediately on hit', () => {
  const rootRect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 };
  const rt = createGateRuntime({ props: PROPS, rect: { top: 2600, bottom: 2680, left: 0, right: 500, width: 500, height: 80 }, rootRect });
  const firstPaint = rt.mount();
  assertLazy(firstPaint);
  assert.equal(rt.observers.length, 1);
  const io = rt.observers[0];
  assert.deepEqual(io.options.rootMargin, '800px 0px');
  assert.equal(io.options.threshold, 0);
  assert.ok(io.options.root && typeof io.options.root.getBoundingClientRect === 'function', 'root is the conversation scroll container');
  assert.ok(io.target && typeof io.target.getBoundingClientRect === 'function');

  // Non-intersecting entries are ignored.
  const stillLazy = rt.fireIntersection({ isIntersecting: false, intersectionRatio: 0 });
  assertLazy(stillLazy);
  assert.equal(io.disconnected, false);

  // A real intersection renders Markdown synchronously with no idle/timer wait.
  const activated = rt.fireIntersection({ isIntersecting: true, intersectionRatio: 1 });
  assertMarkdown(activated);
  assert.equal(io.disconnected, true);
  assert.equal(rt.idleCalls.length, 0);
  assert.equal(rt.timerCalls.length, 0);
});

test('P2-2: no scroll container falls back to the window viewport band', () => {
  const visible = createGateRuntime({ props: PROPS, rect: { top: 100, bottom: 180, left: 0, right: 500, width: 500, height: 80 } });
  assertMarkdown(visible.mount());
  const offscreen = createGateRuntime({ props: PROPS, rect: { top: 2000, bottom: 2080, left: 0, right: 500, width: 500, height: 80 } });
  assertLazy(offscreen.mount());
  assert.equal(offscreen.observers[0].options.root, null);
});

test('P2-2: streaming=true and short (<320 chars) or hidden zero-size nodes are handled correctly', () => {
  const streamRt = createGateRuntime({ props: { text: LONG, streaming: true }, rect: { top: 2600, bottom: 2680, left: 0, right: 500, width: 500, height: 80 }, rootRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 } });
  assertMarkdown(streamRt.mount());
  assert.equal(streamRt.observers.length, 0, 'streaming text never waits for visibility');

  const shortText = 'short **markdown**';
  const shortRt = createGateRuntime({ props: { text: shortText, streaming: false }, rect: { top: 2600, bottom: 2620, left: 0, right: 100, width: 100, height: 20 }, rootRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 } });
  const shortPaint = shortRt.mount();
  assert.notEqual(shortPaint.type, 'div');
  assert.equal(shortPaint.props.text, shortText);
  assert.equal(shortRt.observers.length, 0);

  // display:none / unattached node reports a zero rect: must NOT bulk-hydrate, waits for IO.
  const hiddenRt = createGateRuntime({ props: PROPS, rect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }, rootRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 } });
  assertLazy(hiddenRt.mount());
  assert.equal(hiddenRt.observers.length, 1);
  hiddenRt.setRect({ top: 200, bottom: 280, left: 0, right: 500, width: 500, height: 80 });
  assertMarkdown(hiddenRt.fireIntersection());
});

test('P2-2: text change re-observes an off-screen gated node with the new text and still activates on hit', () => {
  const rootRect = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 };
  const rt = createGateRuntime({ props: PROPS, rect: { top: 2600, bottom: 2680, left: 0, right: 500, width: 500, height: 80 }, rootRect });
  assertLazy(rt.mount());
  const firstIo = rt.observers[0];
  const UPDATED = `${LONG}\n\n追加段落 ${'x'.repeat(360)}`;
  rt.setProps({ text: UPDATED, streaming: false });
  const afterUpdate = rt.settle();
  assertLazy(afterUpdate, UPDATED);
  assert.equal(firstIo.disconnected, true, 'old observer cleaned up');
  assert.equal(rt.observers.length, 2);
  const activated = rt.fireIntersection({ isIntersecting: true, intersectionRatio: 1 });
  assert.equal(activated.type === 'div', false);
  assert.equal(activated.props.text, UPDATED);
});
