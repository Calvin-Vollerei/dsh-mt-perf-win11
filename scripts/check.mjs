#!/usr/bin/env node
// Syntax-check every JS/MJS file shipped by this bundle.
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(m?js)$/.test(entry)) out.push(p);
  }
  return out;
}
let failed = 0;
for (const file of walk(root)) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    console.log('OK  ', file.slice(root.length + 1));
  } catch (error) {
    failed += 1;
    console.error('FAIL', file.slice(root.length + 1), String(error.stderr || error.message));
  }
}
process.exit(failed ? 1 : 0);
