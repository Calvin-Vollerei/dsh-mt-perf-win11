// Regression tests for renderer diagnostics opt-in boundaries.
// The deep probe wraps hot layout/timer APIs; ordinary diagnostics must not
// install it implicitly, and a missing/throwing storage must fail closed.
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
const exports = factory((id) => {
  if (id === 'react') return ReactStub;
  throw new Error('unexpected require: ' + id);
});
const diagnostics = exports.__diagnostics;
assert.ok(diagnostics && diagnostics.deepDiagnosticsEnabled, 'diagnostics test API exported');

function storageWith(values) {
  return { getItem(key) { return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; } };
}

test('deep diagnostics is disabled when no flag is stored', () => {
  assert.equal(diagnostics.deepDiagnosticsEnabled(storageWith({})), false);
  assert.equal(diagnostics.deep.enabled, false);
});

test('lightweight diagnostics flag alone does not enable the deep probe', () => {
  assert.equal(diagnostics.deepDiagnosticsEnabled(storageWith({
    'dsh-mt-perf-win11:diagnostics': '1'
  })), false);
});

test('deep diagnostics requires its own exact opt-in flag', () => {
  const key = diagnostics.deepKey;
  assert.equal(key, 'dsh-mt-perf-win11:deep-diagnostics');
  assert.equal(diagnostics.deepDiagnosticsEnabled(storageWith({ [key]: '0' })), false);
  assert.equal(diagnostics.deepDiagnosticsEnabled(storageWith({ [key]: 'true' })), false);
  assert.equal(diagnostics.deepDiagnosticsEnabled(storageWith({ [key]: '1' })), true);
});

test('missing or throwing storage fails closed', () => {
  assert.equal(diagnostics.deepDiagnosticsEnabled(undefined), false);
  assert.equal(diagnostics.deepDiagnosticsEnabled(null), false);
  assert.equal(diagnostics.deepDiagnosticsEnabled({}), false);
  assert.equal(diagnostics.deepDiagnosticsEnabled({
    getItem() { throw new Error('storage denied'); }
  }), false);
});

test('startDiagnostics gates installDeepProbe behind the explicit predicate', () => {
  const start = source.slice(source.indexOf('function startDiagnostics()'));
  const body = start.slice(0, start.indexOf('function stopDiagnostics()'));
  const installs = body.match(/installDeepProbe\(\)/g) || [];
  assert.equal(installs.length, 1, 'only one deep-probe installation site');
  assert.match(body, /if \(deepDiagnosticsEnabled\(window\.localStorage\)\) installDeepProbe\(\);/);
});
