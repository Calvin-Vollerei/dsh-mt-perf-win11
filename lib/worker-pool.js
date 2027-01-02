// Small lazy worker_threads pool with task queue, idle retirement and crash recovery.
// Workers are spawned on demand (no idle memory footprint at startup beyond the pool object),
// unref'd while idle so they never hold a process open, and terminated after `idleMs`.

import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./worker.js', import.meta.url);

function toError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

export class WorkerPool {
  constructor({ name = 'worker-pool', maxWorkers = 2, idleMs = 30000, jobTimeoutMs = 120000, workerUrl = WORKER_URL, logger = null } = {}) {
    this.name = name;
    this.maxWorkers = Math.max(1, Math.min(16, Math.round(Number(maxWorkers) || 1)));
    this.idleMs = Math.max(0, Math.round(Number(idleMs) || 0));
    this.jobTimeoutMs = Math.max(1000, Math.round(Number(jobTimeoutMs) || 120000));
    this.workerUrl = workerUrl;
    this.logger = logger;
    this.slots = new Set();
    this.queue = [];
    this.nextId = 1;
    this.closed = false;
    this.counters = {
      spawned: 0,
      completed: 0,
      failed: 0,
      timedOut: 0,
      terminatedIdle: 0,
      totalMs: 0,
      lastMs: 0,
      maxMs: 0,
      threadIds: [],
    };
  }

  get stats() {
    let active = 0;
    for (const slot of this.slots) if (slot.busy) active += 1;
    return {
      name: this.name,
      maxWorkers: this.maxWorkers,
      liveWorkers: this.slots.size,
      active,
      queued: this.queue.length,
      spawned: this.counters.spawned,
      completed: this.counters.completed,
      failed: this.counters.failed,
      timedOut: this.counters.timedOut,
      terminatedIdle: this.counters.terminatedIdle,
      totalMs: this.counters.totalMs,
      lastMs: this.counters.lastMs,
      maxMs: this.counters.maxMs,
      threadIds: this.counters.threadIds.slice(-8),
    };
  }

  setMaxWorkers(n) {
    const next = Math.max(1, Math.min(16, Math.round(Number(n) || 1)));
    this.maxWorkers = next;
    // retire idle workers above the new cap; busy ones retire when they finish
    for (const slot of Array.from(this.slots)) {
      if (!slot.busy && this.slots.size > this.maxWorkers) this._retire(slot, 'cap-shrink');
    }
    this._drain();
  }

  run(type, payload = {}, options = {}) {
    if (this.closed) return Promise.reject(new Error('worker pool is closed'));
    const priority = Number.isFinite(options.priority) ? options.priority : 10;
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.nextId++, type, payload, resolve, reject, enqueuedAt: Date.now(), priority });
      this.queue.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
      this._drain();
    });
  }

  _spawn() {
    const worker = new Worker(this.workerUrl);
    const slot = { worker, busy: false, job: null, idleTimer: null, jobTimer: null, threadId: null, startedAt: Date.now() };
    this.slots.add(slot);
    this.counters.spawned += 1;
    worker.unref();
    worker.on('message', (message) => this._onMessage(slot, message));
    worker.on('error', (error) => this._onFailure(slot, error));
    worker.on('exit', (code) => {
      if (!slot.busy && !slot.retiring) return; // normal idle exit
      if (slot.busy && slot.job) {
        this._finishJob(slot, new Error(`worker exited unexpectedly with code ${code}`));
      }
      this._removeSlot(slot);
      this._drain();
    });
    return slot;
  }

  _removeSlot(slot) {
    if (slot.idleTimer) { clearTimeout(slot.idleTimer); slot.idleTimer = null; }
    if (slot.jobTimer) { clearTimeout(slot.jobTimer); slot.jobTimer = null; }
    this.slots.delete(slot);
  }

  _retire(slot, reason) {
    if (!slot || slot.busy) return;
    slot.retiring = true;
    this._removeSlot(slot);
    try { slot.worker.terminate(); } catch { /* ignore */ }
    if (reason === 'idle') this.counters.terminatedIdle += 1;
  }

  _onFailure(slot, error) {
    const err = toError(error);
    if (slot.busy && slot.job) this._finishJob(slot, err);
    this._removeSlot(slot);
    try { slot.worker.terminate(); } catch { /* ignore */ }
    if (this.logger?.warn) this.logger.warn(`${this.name}: worker error: ${err.message}`);
    this._drain();
  }

  _onMessage(slot, message) {
    if (slot.threadId === null && Number.isInteger(message?.threadId)) {
      slot.threadId = message.threadId;
      this.counters.threadIds.push(message.threadId);
    }
    const job = slot.job;
    if (!job || message?.id !== job.id) return;
    if (message.ok) {
      const ms = Date.now() - job.enqueuedAt;
      this.counters.lastMs = ms;
      if (ms > this.counters.maxMs) this.counters.maxMs = ms;
      this.counters.totalMs += ms;
      this._finishJob(slot, null, message.result);
    } else {
      this._finishJob(slot, new Error(message.error || 'worker task failed'));
    }
  }

  _finishJob(slot, error, result) {
    const job = slot.job;
    if (!job) return;
    if (slot.jobTimer) { clearTimeout(slot.jobTimer); slot.jobTimer = null; }
    slot.job = null;
    slot.busy = false;
    if (error) {
      this.counters.failed += 1;
      job.reject(error);
    } else {
      this.counters.completed += 1;
      job.resolve(result);
    }
    if (this.idleMs > 0) {
      slot.idleTimer = setTimeout(() => this._retire(slot, 'idle'), this.idleMs);
      slot.idleTimer.unref?.();
    }
    try { slot.worker.unref(); } catch { /* ignore */ }
    this._drain();
  }

  _assign(slot, job) {
    slot.busy = true;
    slot.job = job;
    if (slot.idleTimer) { clearTimeout(slot.idleTimer); slot.idleTimer = null; }
    try { slot.worker.ref(); } catch { /* ignore */ }
    slot.jobTimer = setTimeout(() => {
      if (slot.job === job) {
        this.counters.timedOut += 1;
        this._finishJob(slot, new Error(`worker task timed out after ${this.jobTimeoutMs}ms`));
        try { slot.worker.terminate(); } catch { /* ignore */ }
        this.slots.delete(slot);
        this._drain();
      }
    }, this.jobTimeoutMs);
    slot.jobTimer.unref?.();
    slot.worker.postMessage({ id: job.id, type: job.type, payload: job.payload });
  }

  _drain() {
    if (this.closed) return;
    while (this.queue.length > 0) {
      let slot = null;
      for (const candidate of this.slots) {
        if (!candidate.busy && !candidate.retiring) { slot = candidate; break; }
      }
      if (!slot) {
        if (this.slots.size >= this.maxWorkers) break;
        slot = this._spawn();
      }
      const job = this.queue.shift();
      this._assign(slot, job);
    }
  }

  shutdown() {
    if (this.closed) return;
    this.closed = true;
    const err = new Error('worker pool shutdown');
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      job.reject(err);
    }
    for (const slot of Array.from(this.slots)) {
      const worker = slot.worker;
      if (slot.busy && slot.job) {
        const job = slot.job;
        slot.job = null;
        slot.busy = false;
        job.reject(err);
      }
      this._removeSlot(slot);
      try { worker.terminate(); } catch { /* ignore */ }
    }
    this.slots.clear();
  }
}
