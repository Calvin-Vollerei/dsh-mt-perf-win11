#!/usr/bin/env node
// Auditable patch (conversation P2-5): BoundConversation.publish keeps the 3-frame
// requestAnimationFrame batching for animation-frame publications (settle-assistant),
// but adds a 80ms setTimeout fallback so the settled snapshot is published even when
// rAF is paused/throttled (minimized/background window). A per-schedule token makes
// stale rAF callbacks no-ops; cancelFrame clears both the frame and the timer.
// Run from any cwd: node scripts/patch-conversation-settle.mjs
// Idempotent: a bundle already carrying frameToken is left untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', 'lib', 'core-bundles', 'conversation.client.js');
let src = fs.readFileSync(file, 'utf8');

if (src.includes('frameToken')) {
  if (!src.includes('this.frameTimer=setTimeout(')) throw new Error('already marked but settle fallback body is not the patched form');
  console.log('already patched');
  process.exit(0);
}

function replaceOnce(name, from, to) {
  const at = src.indexOf(from);
  if (at < 0) throw new Error(`anchor not found: ${name}`);
  if (src.indexOf(from, at + 1) >= 0) throw new Error(`anchor not unique: ${name}`);
  src = src.slice(0, at) + to + src.slice(at + from.length);
}

// 1. Declare frameToken/frameTimer beside the existing frame class field.
replaceOnce(
  'class-fields',
  'revision=-1;frame;following=false;folded=false;',
  'revision=-1;frame;frameToken;frameTimer;following=false;folded=false;',
);

// 2. Replace publish/cancelFrame (flush untouched).
const oldPublish = 'publish(publication){if(publication===`none`)return;if(publication===`animation-frame`&&typeof requestAnimationFrame===`function`){if(this.frame!==void 0)return;this.frame=requestAnimationFrame(()=>{this.frame=requestAnimationFrame(()=>{this.frame=requestAnimationFrame(()=>{this.frame=void 0;this.flush()})})});return}this.cancelFrame();this.flush()}cancelFrame(){if(this.frame!==void 0&&typeof cancelAnimationFrame===`function`)cancelAnimationFrame(this.frame);this.frame=void 0}flush(){this.publishing(()=>this.assembler.flush())}';

const newPublish = [
  'publish(publication){if(publication===`none`)return;',
  'if(publication===`animation-frame`&&typeof requestAnimationFrame===`function`){if(this.frame!==void 0)return;',
  'const token={};this.frameToken=token;',
  'const step=next=>{if(this.frameToken!==token)return;if(next===3){this.frame=void 0;this.frameToken=void 0;const timer=this.frameTimer;if(timer!==void 0){clearTimeout(timer);this.frameTimer=void 0}this.flush();return}this.frame=requestAnimationFrame(()=>step(next+1))};',
  'this.frame=requestAnimationFrame(()=>step(1));',
  'if(typeof setTimeout===`function`)this.frameTimer=setTimeout(()=>{if(this.frameToken!==token)return;this.cancelFrame();this.flush()},80);',
  'return}',
  'this.cancelFrame();this.flush()',
  '}',
  'cancelFrame(){this.frameToken=void 0;if(this.frame!==void 0&&typeof cancelAnimationFrame===`function`)cancelAnimationFrame(this.frame);this.frame=void 0;const timer=this.frameTimer;if(timer!==void 0){clearTimeout(timer);this.frameTimer=void 0}}',
  'flush(){this.publishing(()=>this.assembler.flush())}',
].join('');

replaceOnce('publish-cancelFrame', oldPublish, newPublish);

// 3. Sanity: fallback delay stays inside the agreed 60-100ms bracket and only the intended
// settle-assistant call site was changed (mapping itself stays animation-frame).
const delay = /this\.frameTimer=setTimeout\(\(\)=>\{if\(this\.frameToken!==token\)return;this\.cancelFrame\(\);this\.flush\(\)\},(\d+)\)/.exec(src);
if (!delay || Number(delay[1]) < 60 || Number(delay[1]) > 100) throw new Error('fallback delay out of 60-100ms bracket');
if (!src.includes('case`settle-assistant`:this.publish((p=>p===`immediate`?`animation-frame`:p)(this.assembler.settleAssistant(window.change.attemptId,window.change.entry)));return')) {
  throw new Error('settle-assistant call site no longer carries the expected animation-frame mapping');
}

fs.writeFileSync(file, src, 'utf8');
console.log('patched', file, Buffer.byteLength(src, 'utf8'), 'bytes');
