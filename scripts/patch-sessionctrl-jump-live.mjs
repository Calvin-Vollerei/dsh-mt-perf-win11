#!/usr/bin/env node
// Auditable patch: keep the live tail while a windowed jump shows early history.
// Run against the P6 bundle (SHA-256 0027b292... / 104131 bytes):
//   node scripts/patch-sessionctrl-jump-live.mjs
// The script is a no-op when the bundle already carries `liveDetached`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', 'lib', 'core-bundles', 'sessionctrl.client.js');
let src = fs.readFileSync(file, 'utf8');
if (src.includes('liveDetached=false')) {
  console.log('already patched');
  process.exit(0);
}

function replaceOnce(name, from, to) {
  const at = src.indexOf(from);
  if (at < 0) throw new Error(`anchor not found: ${name}`);
  if (src.indexOf(from, at + 1) >= 0) throw new Error(`anchor not unique: ${name}`);
  src = src.slice(0, at) + to + src.slice(at + from.length);
}

// 1. Session fields: retained live tail + detached flag.
replaceOnce(
  'fields',
  'pendingHistory=null;jumpCommit=null;',
  'pendingHistory=null;jumpCommit=null;liveDetached=false;liveTail=null;',
);

// 2. installWindow: optional detachTail keeps ClientAssistantStream state on the live tail.
replaceOnce(
  'installWindow-head',
  'installWindow(entries,hasMore,projections,assistantStream){const visible=this.assistantStream.replace(entries,assistantStream);',
  'installWindow(entries,hasMore,projections,assistantStream,detachTail){let visible;if(detachTail===true){if(!this.liveDetached||this.liveTail===null)this.captureLiveTail();if(this.liveDetached&&this.liveTail!==null)visible=[...entries];else visible=this.assistantStream.replace(entries,assistantStream)}else{this.liveDetached=false;this.liveTail=null;visible=this.assistantStream.replace(entries,assistantStream)}',
);

// 3. Live tail helpers inserted before appendLive.
const helpers = [
  'captureLiveTail(){const current=this.eventSource.getSnapshot().entries;let first=-1,last=-1;for(const e of current){if(e.type===`event`){if(first<0)first=e.event.seq;if(e.event.seq>last)last=e.event.seq}}if(first<0)return false;this.liveTail={entries:current.slice(),firstSeq:first,lastSeq:last,hasMore:this.hasMore};this.liveDetached=true;return true}',
  'clearLiveTail(){this.liveDetached=false;this.liveTail=null}',
  'liveTailAppend(entry){const tail=this.liveTail;if(tail===null)return;const entries=tail.entries;const seq=entry.event.seq;if(entry.type===`event`){if(seq<=tail.lastSeq){for(const e of entries)if(e.type===`event`&&e.event.seq===seq)return}entries.push(entry);if(seq>tail.lastSeq)tail.lastSeq=seq;if(tail.firstSeq<0)tail.firstSeq=seq}else entries.push(entry)}',
  'liveTailSettle(attemptId,entry){const tail=this.liveTail;if(tail===null)return;const entries=tail.entries.filter(candidate=>candidate.type!==`transient`||candidate.event.data.attemptId!==attemptId);if(entry!==void 0){if(entry.type===`event`&&entry.event.seq>tail.lastSeq)tail.lastSeq=entry.event.seq;const index=entries.findIndex(candidate=>candidate.event.seq>entry.event.seq);if(index<0)entries.push(entry);else entries.splice(index,0,entry)}tail.entries=entries}',
  'reattachLiveTail(){const tail=this.liveTail;if(!this.liveDetached||tail===null||tail.entries.length===0)return false;const entries=tail.entries;this.liveDetached=false;this.liveTail=null;const events=this.events;if(events!==void 0){if(events.buffered!==void 0){events.buffered.records=[];events.buffered.hostHasMore=false}if(typeof events.releaseBefore===`function`)events.releaseBefore(tail.firstSeq)}if(this.olderRequest!==null){if(this.loadingOlder&&!this.olderRequest.recovering){this.olderRequest.invalidated=true;this.olderRequest.page=null}else this.clearOlderHistory()}this.baseSeq=SessionLogOffset(tail.firstSeq);this.hasMore=tail.hasMore;this.historyWasPartial||=tail.hasMore;this.eventSource.replace(entries.slice(),tail.hasMore);this.notifier.markDirty();return true}',
].join('');
replaceOnce('helpers', 'appendLive(entry){', helpers + 'appendLive(entry){');

// 4. appendLive: divert live entries into the retained tail while detached; new user turns bring the tail back.
replaceOnce(
  'appendLive',
  'appendLive(entry){const event=entry.event;const awaitingFirstTurn=this.firstPromptPendingTurn;if(event.type===`turn/start`)this.firstPromptPendingTurn=false;this.eventSource.append(entry);this.observeSubmissionEvent(event);return awaitingFirstTurn!==this.firstPromptPendingTurn}',
  'appendLive(entry){const event=entry.event;const awaitingFirstTurn=this.firstPromptPendingTurn;if(event.type===`turn/start`)this.firstPromptPendingTurn=false;if(this.liveDetached&&this.liveTail!==null){this.liveTailAppend(entry);this.observeSubmissionEvent(event);if(this.pendingHistory===null&&this.jumpPromise===null&&(event.type===`turn/start`||event.type===`user/message`&&event.data?.source?.kind===`user`))this.reattachLiveTail();return awaitingFirstTurn!==this.firstPromptPendingTurn}this.eventSource.append(entry);this.observeSubmissionEvent(event);return awaitingFirstTurn!==this.firstPromptPendingTurn}',
);

// 5. publishAssistantEntry: route settlement / abandonment / transient into the retained tail when detached.
replaceOnce(
  'publishAssistantEntry',
  'if(result?.type===`settlement`){this.eventSource.settleAssistant(result.attemptId,result.entry);this.observeSubmissionEvent(result.entry.event);this.notifier.markDirty();return}if(result?.type===`abandonment`){this.eventSource.settleAssistant(result.attemptId);this.notifier.markDirty();return}if(result?.type===`publish`){const changed=this.appendLive(result.entry);if(result.retireAttemptId!==void 0)this.eventSource.settleAssistant(result.retireAttemptId);if(changed||result.retireAttemptId!==void 0)this.notifier.markDirty()}else if(result?.type===`transient`)this.eventSource.append(result.entry)}',
  'if(result?.type===`settlement`){if(this.liveDetached)this.liveTailSettle(result.attemptId,result.entry);else this.eventSource.settleAssistant(result.attemptId,result.entry);this.observeSubmissionEvent(result.entry.event);this.notifier.markDirty();return}if(result?.type===`abandonment`){if(this.liveDetached)this.liveTailSettle(result.attemptId);else this.eventSource.settleAssistant(result.attemptId);this.notifier.markDirty();return}if(result?.type===`publish`){const changed=this.appendLive(result.entry);if(result.retireAttemptId!==void 0){if(this.liveDetached)this.liveTailSettle(result.retireAttemptId);else this.eventSource.settleAssistant(result.retireAttemptId)}if(changed||result.retireAttemptId!==void 0)this.notifier.markDirty()}else if(result?.type===`transient`){if(this.liveDetached)this.liveTailAppend(result.entry);else this.eventSource.append(result.entry)}}',
);

// 6. loadThrough: fast reattach when target lies in the retained live tail; jump commit detaches instead of wiping the tail.
replaceOnce(
  'loadThrough-beyond',
  'const beyond=seq>lastSeq;if(!beyond&&(!this.hasMore||this.baseSeq<=seq))return Promise.resolve();',
  'const beyond=seq>lastSeq;if(beyond&&this.liveDetached&&this.liveTail!==null&&seq>=this.liveTail.firstSeq&&seq<=this.liveTail.lastSeq){this.reattachLiveTail();return Promise.resolve()}if(!beyond&&(!this.hasMore||this.baseSeq<=seq))return Promise.resolve();',
);
replaceOnce(
  'loadThrough-commit',
  'this.pendingHistory=null;this.installWindow(slice,hasMoreWindow)}',
  'this.pendingHistory=null;this.installWindow(slice,hasMoreWindow,void 0,void 0,true)}',
);

// 7. Reset retained tail on stream teardown / failure.
replaceOnce(
  'resync',
  'async resync(){if(this.openState===`cold`)return;const generation=++this.openGeneration;this.clearOlderHistory();',
  'async resync(){if(this.openState===`cold`)return;const generation=++this.openGeneration;this.clearOlderHistory();this.clearLiveTail();',
);
replaceOnce(
  'disconnect',
  'this.baseSeq=SessionLogOffset(0);this.hasMore=false;this.eventSource.replace([],false);',
  'this.baseSeq=SessionLogOffset(0);this.hasMore=false;this.clearLiveTail();this.eventSource.replace([],false);',
);
replaceOnce(
  'dispose',
  'this.openGeneration++;this.clearOlderHistory();const events=this.events;this.events=void 0;await events?.dispose()}',
  'this.openGeneration++;this.clearOlderHistory();this.clearLiveTail();const events=this.events;this.events=void 0;await events?.dispose()}',
);
replaceOnce(
  'failEventStream',
  'this.openGeneration++;this.clearOlderHistory();this.events=void 0;this.openPromise=null;this.openState=`error`;',
  'this.openGeneration++;this.clearOlderHistory();this.clearLiveTail();this.events=void 0;this.openPromise=null;this.openState=`error`;',
);

// 8. Snapshot exposes whether the visible window is detached from the retained live tail.
replaceOnce(
  'buildSnapshot',
  'hasMore:this.hasMore,historyWasPartial:this.historyWasPartial,',
  'hasMore:this.hasMore,liveDetached:this.liveDetached,historyWasPartial:this.historyWasPartial,',
);

fs.writeFileSync(file, src, 'utf8');
console.log('patched', file, Buffer.byteLength(src, 'utf8'), 'bytes');
