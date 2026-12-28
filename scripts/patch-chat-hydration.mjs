#!/usr/bin/env node
// Auditable patch (chat P2-2): HistoryMarkdownGate hydrates visible/prefetch-band
// history synchronously in useLayoutEffect (before first paint), keeps raw-text
// placeholders + IntersectionObserver only for truly off-screen nodes, and
// activates immediately on intersection (no requestIdleCallback 80ms wait).
// Run from any cwd: node scripts/patch-chat-hydration.mjs
// Idempotent: a bundle already carrying HISTORY_MARKDOWN_GATE_MARGIN is left untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', 'lib', 'core-bundles', 'chat.client.js');
let src = fs.readFileSync(file, 'utf8');

if (src.includes('HISTORY_MARKDOWN_GATE_MARGIN')) {
  if (!src.includes('setActive(true)},{root:el.closest')) throw new Error('already marked but gate body is not the patched form');
  console.log('already patched');
  process.exit(0);
}

function replaceOnce(name, from, to) {
  const at = src.indexOf(from);
  if (at < 0) throw new Error(`anchor not found: ${name}`);
  if (src.indexOf(from, at + 1) >= 0) throw new Error(`anchor not unique: ${name}`);
  src = src.slice(0, at) + to + src.slice(at + from.length);
}

// 1. Export the prefetch margin next to the 320-char gate threshold.
replaceOnce(
  'gate-const',
  'const HISTORY_MARKDOWN_GATE_MIN_CHARS=320;const HistoryMarkdownGate=',
  'const HISTORY_MARKDOWN_GATE_MIN_CHARS=320;const HISTORY_MARKDOWN_GATE_MARGIN=800;const HistoryMarkdownGate=',
);

// 2. Replace the hooks block: layout-effect synchronous band check + IO immediate activation.
const oldHooks = [
  'const shouldGate=streaming!==true&&typeof text===`string`&&text.length>=HISTORY_MARKDOWN_GATE_MIN_CHARS;',
  'const[active,setActive]=(0,react.useState)(()=>!shouldGate);const ref=(0,react.useRef)(null);',
  '(0,react.useEffect)(()=>{if(active||!shouldGate)return;const el=ref.current;if(el===null)return;if(typeof IntersectionObserver!==`function`){setActive(true);return}',
  'const io=new IntersectionObserver(entries=>{if(!entries.some(entry=>entry.isIntersecting||entry.intersectionRatio>0))return;io.disconnect();const run=()=>setActive(true);if(typeof requestIdleCallback===`function`)requestIdleCallback(run,{timeout:80});else setTimeout(run,0)},{root:el.closest(`[data-conversation-scroll]`)||null,rootMargin:`800px 0px`,threshold:0});io.observe(el);return()=>io.disconnect()},[active,shouldGate,text]);',
  '(0,react.useEffect)(()=>{if(!shouldGate&&!active)setActive(true)},[shouldGate,active]);',
].join('');

const newHooks = [
  'const shouldGate=streaming!==true&&typeof text===`string`&&text.length>=HISTORY_MARKDOWN_GATE_MIN_CHARS;',
  'const[active,setActive]=(0,react.useState)(()=>!shouldGate);const ref=(0,react.useRef)(null);',
  // Layout effect: runs after DOM mount and on deps change, before paint. A node whose box is already
  // inside the scroll container's viewport expanded by MARGIN (same 800px vertical band as rootMargin)
  // flips active synchronously; React re-renders it to Markdown before the browser paints. Zero-size
  // boxes are hidden (display:none / unattached) and are not hydrated.
  '(0,react.useLayoutEffect)(()=>{if(active||!shouldGate)return;const el=ref.current;if(el===null)return;if(typeof IntersectionObserver!==`function`){setActive(true);return}const rect=el.getBoundingClientRect();if(rect.width===0&&rect.height===0)return;const scroller=el.closest(`[data-conversation-scroll]`)||null;const view=scroller!==null?scroller.getBoundingClientRect():{top:0,left:0,right:typeof window!==`undefined`?window.innerWidth:document.documentElement.clientWidth,bottom:typeof window!==`undefined`?window.innerHeight:document.documentElement.clientHeight};const margin=HISTORY_MARKDOWN_GATE_MARGIN;if(rect.bottom>=view.top-margin&&rect.top<=view.bottom+margin&&rect.right>=view.left&&rect.left<=view.right)setActive(true)},[active,shouldGate,text]);',
  // Passive effect: off-screen nodes keep the raw-text placeholder and wait for IntersectionObserver;
  // on a hit activate immediately (no requestIdleCallback 80ms delay, no extra timer).
  '(0,react.useEffect)(()=>{if(active||!shouldGate)return;const el=ref.current;if(el===null)return;if(typeof IntersectionObserver!==`function`){setActive(true);return}const io=new IntersectionObserver(entries=>{if(!entries.some(entry=>entry.isIntersecting||entry.intersectionRatio>0))return;io.disconnect();setActive(true)},{root:el.closest(`[data-conversation-scroll]`)||null,rootMargin:`800px 0px`,threshold:0});io.observe(el);return()=>io.disconnect()},[active,shouldGate,text]);',
  '(0,react.useEffect)(()=>{if(!shouldGate&&!active)setActive(true)},[shouldGate,active]);',
].join('');

replaceOnce('gate-hooks', oldHooks, newHooks);

// 3. No requestIdleCallback wait may remain inside the gate.
if (/requestIdleCallback\(run,\{timeout:80\}\)/.test(src)) throw new Error('old idle wait still present');

fs.writeFileSync(file, src, 'utf8');
console.log('patched', file, Buffer.byteLength(src, 'utf8'), 'bytes');
