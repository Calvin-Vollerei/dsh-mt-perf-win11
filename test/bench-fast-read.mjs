#!/usr/bin/env node
// Standalone benchmark: stock snapshotLive clone vs windowed readEvent fast path.
// Usage: node test/bench-fast-read.mjs [events=20000] [textChars=2000] [rounds=3]

import { performance } from 'node:perf_hooks';
import { tryReadLiveEvent, cloneSessionEventForRead } from '../lib/fast-read.js';

const events = Number(process.argv[2] || 20000);
const textChars = Number(process.argv[3] || 2000);
const rounds = Number(process.argv[4] || 3);

function buildSession(eventCount, chars) {
  const list = [];
  const filler = 'x'.repeat(Math.max(1, chars));
  for (let i = 0; i < eventCount; i += 1) {
    list.push({
      seq: i,
      time: 1790000000000 + i,
      type: i % 3 === 0 ? 'assistant/message' : i % 3 === 1 ? 'tool/result' : 'user/message',
      data: i % 3 === 2
        ? { turn: Math.floor(i / 100), text: `u${i} ${filler}` }
        : { turn: Math.floor(i / 100), step: i, message: { role: i % 3 === 0 ? 'assistant' : 'tool', content: [{ type: 'text', text: `p${i} ${filler}` }] } },
    });
  }
  let cached = null;
  return {
    header: { id: 'session-bench', version: 4, createdAt: 1 },
    inheritedEventCount: 0,
    get seq() { return list.length; },
    snapshotEvents(from = 0, to = list.length) {
      if (from === 0 && to === list.length) return (cached ??= Object.freeze(list.slice()));
      return Object.freeze(list.slice(from, to));
    },
    raw: list,
  };
}

function stockReadEvent(live, request) {
  const header = structuredClone(live.header);
  const all = live.snapshotEvents().map((e) => cloneSessionEventForRead(e));
  const target = all[request.seq];
  const start = Math.max(0, request.seq - (request.before || 0));
  const end = Math.min(live.seq - 1, request.seq + (request.after || 0));
  const eventsWindow = all.slice(start, end + 1).map((e) => (e === target ? target : cloneSessionEventForRead(e)));
  return { session: header, inheritedEventCount: live.inheritedEventCount, target, events: eventsWindow, startSeq: start, endSeq: end };
}

const live = buildSession(events, textChars);
const sessions = { get(id) { return id === live.header.id ? live : undefined; } };
const seq = Math.floor(events / 2);
const request = { sessionId: live.header.id, seq, before: 2, after: 2 };

console.log(`# dsh-mt-perf-win11 readEvent benchmark`);
console.log(`events=${events} textChars=${textChars} ~approx uncompressed=${(events * textChars / 1048576).toFixed(1)} MiB`);
// warm caches
tryReadLiveEvent({ sessions, request, maxWindow: 50 });
stockReadEvent(live, request);

const stockTimes = [];
const fastTimes = [];
for (let i = 0; i < rounds; i += 1) {
  let t0 = performance.now();
  const s = stockReadEvent(live, request);
  stockTimes.push(performance.now() - t0);
  t0 = performance.now();
  const f = tryReadLiveEvent({ sessions, request, maxWindow: 50 });
  fastTimes.push(performance.now() - t0);
  if (s.events.length !== f.events.length) throw new Error('result length mismatch');
}
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const fmt = (n) => `${n.toFixed(2)} ms`;
console.log(`stock snapshotLive  : ${stockTimes.map(fmt).join(', ')}  avg=${fmt(avg(stockTimes))}`);
console.log(`windowed fast path  : ${fastTimes.map(fmt).join(', ')}  avg=${fmt(avg(fastTimes))}`);
console.log(`speedup (avg)       : ${(avg(stockTimes) / Math.max(0.001, avg(fastTimes))).toFixed(1)}x`);
console.log(`events cloned       : stock≈${events + 1}  fast=${request.before + request.after + 1} (window) + header`);
