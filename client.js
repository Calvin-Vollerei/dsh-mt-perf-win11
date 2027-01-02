// dsh-mt-perf-win11 — client (Web UI) half.
// 1) Registers “设置 → 多线程性能” panel showing live Host stats (CPU topology, readEvent
//    fast-path wins, worker pool, warmup progress) and host/client switches via same-origin API.
// 2) Optional lightweight renderer relief for very long conversations:
//    - interaction-first adaptive batching of transient streaming frames;
//    - defer requestAnimationFrame callbacks while document.hidden.
//    (The 1.0.1 content-visibility experiment is permanently retired.)
// Everything is additive and removed on dispose.

window.__ModuleLoader__.load({
  id: 'dsh-mt-perf-win11',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;

    var NS = 'dsh-mt-perf-win11';
    var VERSION = '1.0.8';
    var CLIENT_STORE = 'dsh-mt-perf-win11:client';
    var CV_CLASS = 'dsh-mtp-cv';
    var CV_VAR = '--dsh-mtp-cis';
    var STYLE_ID = 'dsh-mt-perf-win11-style';
    var GEN = 0;
    var GLOBAL_DISPOSE_KEY = '__dshMtpWin11Dispose';

    var zh = {
      title: '多线程性能',
      subtitle: 'DeepSeek Harness 性能优化 · readEvent 窗口化快速路径',
      loading: '正在读取宿主状态…',
      hostUnavailable: '未取到宿主状态（插件可能尚未激活或已被禁用）。',
      topology: 'CPU 拓扑',
      cores: '{p}P + {e}E / {logical} 线程',
      nonHybrid: '{p} 核 / {logical} 线程（非混合架构）',
      source: '数据来源',
      fastRead: 'readEvent 快速路径',
      calls: '总调用',
      fastCalls: '快速命中',
      fallbackCalls: '回退原路径',
      avgFast: '快速路径平均',
      maxFast: '快速路径最大',
      eventsSkipped: '跳过的事件克隆（累计）',
      savedNote: '原路径每次都会深拷贝整个实时会话；快速路径只克隆目标事件及前后窗口。',
      workers: '后台 worker 线程池',
      workerPool: '运行中 / 上限',
      workerDone: '已完成 / 失败 / 超时',
      workerQueue: '排队 / 峰值耗时',
      warmup: '大会话日志预热',
      warmupPhase: '阶段',
      warmupProgress: '文件 {done}/{total} · {mb} MB',
      warmupEligible: '候选中/已扫描会话',
      warmupLast: '上次耗时',
      warmupDynamic: '动态预热',
      warmupDynamicProgress: '{session} · {phase} · {mb} MB',
      hostOptions: 'Host 侧开关',
      fastReadToggle: 'readEvent 窗口化（消除整会话 structuredClone 冻结）',
      workersToggle: '启用拓扑感知后台 worker 池',
      warmupToggle: '空闲时预热大会话日志到系统文件缓存',
      warmupNow: '立即预热',
      warmupTriggered: '已触发预热',
      refresh: '刷新',
      coreOptions: 'DSH 核心加速补丁',
      coreDesc: '将「加载并跳转到第 N 轮」窗口化提交、历史 Markdown 视口脱水合、折叠组懒挂载与动效合批注入 DSH 内置 app.asar，大幅缓解大会话翻到早期轮次时的高负载。仅当你点击「核心补丁注入」按钮后才会备份并修改 DSH 的 resources/app.asar；注入前自动备份原包，写入或校验失败时会尝试从备份恢复；注入后需完全退出并重启 DSH 生效。当前核心补丁针对已验证的 DSH 0.4.1-alpha.1 核心 bundle，后续版本哈希变化时会显示「不兼容」并拒绝写入，不损坏安装。',
      coreStateLabel: '注入状态',
      coreState_injected: '已注入（若尚未重启 DSH，请完全退出并重启后生效）',
      coreState_not_injected: '未注入（原始 DSH）',
      coreState_partial: '部分注入',
      coreState_unknown: '不兼容（核心版本未知或已被修改）',
      coreState_unavailable: '不可用（未找到或无法读取 app.asar）',
      coreInject: '核心补丁注入',
      coreInjecting: '正在注入并校验…',
      coreInjectSuccess: '注入成功，原包已备份。请完全退出并重启 DSH 后生效。',
      coreAlready: '核心补丁已经注入，无需重复操作。',
      coreInjectFailed: '注入失败：{error}',
      coreBackup: '备份：{path}',
      coreUnsupported: '当前 DSH 核心 bundle 与已验证的 0.4.1-alpha.1 不一致，或被其他补丁修改；核心补丁当前覆盖 0.4.1-alpha.1，后续版本哈希变化也会按未适配拒绝写入以免损坏安装。',
      coreSize: 'app.asar {size} MB · 注入耗时取决于磁盘性能',
      clientOptions: '渲染端优化（当前页面）',
      pauseRafToggle: '窗口隐藏时暂停 requestAnimationFrame 回调',
      adaptiveToggle: '交互优先自适应调度（输入/点击/滚动时暂存并合批后台流式更新）',
      adaptiveActive: '压力 {stress}% · {mode} · 暂存 {queued} 帧 · 已合批 {batches} 批 · 最大延迟 {delay} ms',
      adaptiveError: '自适应调度未生效：{error}',
      note: '常规 Host / Client 优化通过 DSH 公开的插件与服务扩展点接入，不改 app.asar；只有你主动点击设置页「核心补丁注入」按钮后才会备份并修改 DSH 的 resources/app.asar，注入后需完全退出并重启 DSH。其余开关可随时关闭或卸载插件回滚；停用或卸载插件不会还原已注入的 app.asar。',
      phase_idle: '等待调度',
      phase_scheduled: '已安排（延迟执行）',
      phase_disabled: '已关闭',
      phase_scanning: '扫描会话…',
      phase_warming: '并行预热中…',
      phase_done: '完成',
      phase_error: '出错',
      error: '错误',
      enabledOn: '开',
      enabledOff: '关'
    };
    var en = {
      title: 'Multithread performance',
      subtitle: 'DeepSeek Harness performance · windowed readEvent fast path',
      loading: 'Loading host status…',
      hostUnavailable: 'Host status unavailable (plugin not active or disabled).',
      topology: 'CPU topology',
      cores: '{p}P + {e}E / {logical} threads',
      nonHybrid: '{p} cores / {logical} threads (non-hybrid)',
      source: 'Source',
      fastRead: 'readEvent fast path',
      calls: 'Calls',
      fastCalls: 'Fast hits',
      fallbackCalls: 'Fallbacks',
      avgFast: 'Fast avg',
      maxFast: 'Fast max',
      eventsSkipped: 'Event clones skipped',
      savedNote: 'Stock path deep-clones the whole live session per read; fast path clones only target + context window.',
      workers: 'Background worker pool',
      workerPool: 'live / max',
      workerDone: 'done / failed / timed out',
      workerQueue: 'queued / max latency',
      warmup: 'Large session log warmup',
      warmupPhase: 'Phase',
      warmupProgress: 'files {done}/{total} · {mb} MB',
      warmupEligible: 'eligible / scanned sessions',
      warmupLast: 'Last run',
      warmupDynamic: 'Dynamic warmup',
      warmupDynamicProgress: '{session} · {phase} · {mb} MB',
      hostOptions: 'Host switches',
      fastReadToggle: 'Windowed readEvent (removes whole-session structuredClone freeze)',
      workersToggle: 'Enable topology-aware background worker pool',
      warmupToggle: 'Warm large session logs into the OS file cache while idle',
      warmupNow: 'Warm now',
      warmupTriggered: 'Warmup triggered',
      refresh: 'Refresh',
      coreOptions: 'DSH core acceleration patch',
      coreDesc: 'Injects windowed "load and jump to turn N", off-viewport history Markdown hydration, lazy folded-group mounting and motion batching into DSH built-in app.asar to greatly reduce the heavy jump to early turns in very large sessions. Only after you click the "Inject core patch" button does the plugin back up and modify DSH resources/app.asar; the original archive is backed up and verified first, and DSH must be fully quit and restarted after injecting. The core patch currently targets the verified DSH 0.4.0-rc.1 core bundles; if hashes differ in later versions it shows incompatible and refuses to write without damaging the installation.',
      coreStateLabel: 'Injection state',
      coreState_injected: 'Injected (fully quit and restart DSH if you have not already)',
      coreState_not_injected: 'Not injected (stock DSH)',
      coreState_partial: 'Partially injected',
      coreState_unknown: 'Incompatible (unknown or modified core version)',
      coreState_unavailable: 'Unavailable (app.asar not found or unreadable)',
      coreInject: 'Inject core patch',
      coreInjecting: 'Injecting and verifying…',
      coreInjectSuccess: 'Injection succeeded and the original archive was backed up. Fully quit and restart DSH to activate the patch.',
      coreAlready: 'Core patch is already injected.',
      coreInjectFailed: 'Injection failed: {error}',
      coreBackup: 'Backup: {path}',
      coreUnsupported: 'Core bundles do not match the validated DSH 0.4.1-alpha.1 baseline or were modified by another patch; the core patch currently covers 0.4.1-alpha.1, and later versions with changed hashes are also refused as unsupported to avoid damaging the installation.',
      coreSize: 'app.asar {size} MB · injection time depends on disk performance',
      clientOptions: 'Renderer optimisation (this page)',
      pauseRafToggle: 'Defer requestAnimationFrame callbacks while window is hidden',
      adaptiveToggle: 'Interaction-first adaptive scheduling (coalesce background streaming during input/click/scroll)',
      adaptiveActive: 'stress {stress}% · {mode} · queued {queued} frames · {batches} batches · max delay {delay} ms',
      adaptiveError: 'Adaptive scheduler inactive: {error}',
      note: 'Regular Host / Client optimizations use DSH public plugin and service extension points and do not modify app.asar; only after you click the settings "Inject core patch" button does the plugin back up and modify DSH resources/app.asar, and DSH must be fully quit and restarted afterwards. All other switches can be disabled or the plugin uninstalled to roll back; disabling or uninstalling the plugin does not restore an already injected app.asar.',
      phase_idle: 'idle',
      phase_scheduled: 'scheduled',
      phase_disabled: 'disabled',
      phase_scanning: 'scanning sessions…',
      phase_warming: 'warming in parallel…',
      phase_done: 'done',
      phase_error: 'error',
      error: 'Error',
      enabledOn: 'on',
      enabledOff: 'off'
    };

    function interpolate(text, vars) {
      if (!vars) return text;
      return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars[k] === undefined ? m : String(vars[k]); });
    }

    function loadClientCfg() {
      // Experimental and off by default: content-visibility did not remove the
      // measured streaming stalls on large chats, and must not hide [hidden] rows.
      var cfg = { lazyList: false, pauseHiddenRaf: true, interactiveScheduler: true };
      try {
        var raw = window.localStorage.getItem(CLIENT_STORE);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed.lazyList === 'boolean') cfg.lazyList = parsed.lazyList;
          if (parsed && typeof parsed.pauseHiddenRaf === 'boolean') cfg.pauseHiddenRaf = parsed.pauseHiddenRaf;
          if (parsed && typeof parsed.interactiveScheduler === 'boolean') cfg.interactiveScheduler = parsed.interactiveScheduler;
        }
      } catch (e) { void e; }
      // 1.0.2: the experimental content-visibility list path could report zero-height
      // rows while offscreen and cause layout jitter during fast scrolling. Keep it off
      // even when an older saved configuration still has lazyList:true.
      cfg.lazyList = false;
      return cfg;
    }
    function saveClientCfg(cfg) {
      try { window.localStorage.setItem(CLIENT_STORE, JSON.stringify(cfg)); } catch (e) { void e; }
    }

    // ------------------------------------------------------------------
    // Interaction-first adaptive stream scheduler
    // ------------------------------------------------------------------
    // The only frames that may be deferred are valid session/follow
    // assistant-stream chunk frames. Everything else is a barrier: queued
    // chunks are delivered first, in original order, then the barrier is
    // delivered immediately. The original mux receiver is always called,
    // so revisions, indices, parsing, inbox wakeups and protocol errors stay
    // owned by DSH. This is bounded client-side presentation backpressure,
    // not a claim of transport-level flow control.
    var ADAPTIVE_DEFAULTS = {
      enabled: true,
      quietMinMs: 120,
      quietMaxMs: 340,
      maxHoldMinMs: 7000,
      maxHoldMaxMs: 12000,
      batchMaxMs: 220,
      batchDeadband: 0.08,
      serviceEwmaAlpha: 0.6,
      serviceBatchFactor: 2.5,
      maxBatchMs: 5000,
      serviceDecayMs: 18000,
      drainGapMinMs: 16,
      drainGapMaxMs: 120,
      maxFrames: 512,
      maxBytes: 1048576,
      pressureDecayMs: 7000,
      calmThreshold: 0.22,
      criticalThreshold: 0.58,
      sizeNodesLow: 4500,
      sizeNodesHigh: 18000,
      sizeBiasMax: 0.32,
      pointerScrollIntentMs: 900,
      // Harmony-style bounded work slicing: large backlogs are drained across
      // frame-aligned slices (budget in ms and frames) instead of one sync burst.
      sliceThresholdFrames: 48,
      sliceThresholdBytes: 65536,
      sliceMaxFrames: 24,
      sliceMinFrames: 4,
      sliceBudgetMs: 6,
      sizeSampleMs: 15000
    };
    var ADAPTIVE_FOLLOW = 'session/follow';

    function adaptiveClamp(value, lo, hi) {
      return value < lo ? lo : (value > hi ? hi : value);
    }
    function adaptiveRound3(value) {
      return Math.round(value * 1000) / 1000;
    }
    function adaptiveIsRecord(value) {
      return !!value && typeof value === 'object' && !Array.isArray(value);
    }
    function adaptiveIsChunkEnvelope(outer) {
      if (!adaptiveIsRecord(outer) || outer.type !== 'item' || typeof outer.streamId !== 'string') return false;
      var value = outer.value;
      if (!adaptiveIsRecord(value) || value.type !== 'assistant-stream') return false;
      var frame = value.frame;
      return adaptiveIsRecord(frame) && frame.type === 'chunk'
        && typeof frame.attemptId === 'string'
        && typeof frame.revision === 'number' && Number.isFinite(frame.revision)
        && typeof frame.index === 'number' && Number.isFinite(frame.index);
    }
    function adaptiveExtractStreamId(raw) {
      // Only trust the known top-level serializer prefix produced by the DSH mux
      // for item/end/error envelopes. Anything else (reordered keys, a nested
      // streamId inside payload, an unknown type or malformed text) returns null
      // and is handled as a full barrier (flushAll), which is order-safe. Never
      // scan the whole frame for the first "streamId" substring and never
      // JSON.parse here: non-chunk frames such as snapshots can be multi-MB.
      var match = /^\{"type":"(?:item|end|error)","streamId":"([^"]{1,128})"[,}]/.exec(raw);
      return match ? match[1] : null;
    }

    function adaptiveCreatePolicy(overrides, nowFn) {
      var cfg = Object.assign({}, ADAPTIVE_DEFAULTS, overrides || {});
      var now = typeof nowFn === 'function' ? nowFn : function () {
        return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
          ? performance.now() : Date.now();
      };
      var pressure = 0;
      var sizeBias = 0;
      var serviceMs = 0;
      var lastAt = now();

      function decay(t) {
        if (t > lastAt) {
          pressure *= Math.exp(-(t - lastAt) / Math.max(1, cfg.pressureDecayMs));
          serviceMs *= Math.exp(-(t - lastAt) / Math.max(1, cfg.serviceDecayMs));
          lastAt = t;
          if (pressure < 0.0005) pressure = 0;
          if (serviceMs < 0.5) serviceMs = 0;
        }
      }
      function compute(t) {
        var at = typeof t === 'number' ? t : now();
        decay(at);
        var stress = adaptiveClamp(pressure + sizeBias, 0, 1);
        var mode = stress < cfg.calmThreshold ? 'calm' : (stress < cfg.criticalThreshold ? 'guarded' : 'critical');
        var batchT = adaptiveClamp((stress - cfg.batchDeadband) / Math.max(0.01, 1 - cfg.batchDeadband), 0, 1);
        var baseBatch = cfg.batchMaxMs * batchT;
        var serviceBatch = serviceMs * stress * cfg.serviceBatchFactor;
        var batchMs = Math.round(Math.min(cfg.maxBatchMs, Math.max(baseBatch, serviceBatch)));
        return {
          pressure: adaptiveRound3(pressure),
          sizeBias: adaptiveRound3(sizeBias),
          serviceMs: adaptiveRound3(serviceMs),
          stress: adaptiveRound3(stress),
          mode: mode,
          quietMs: Math.round(cfg.quietMinMs + (cfg.quietMaxMs - cfg.quietMinMs) * stress),
          maxHoldMs: Math.round(cfg.maxHoldMinMs + (cfg.maxHoldMaxMs - cfg.maxHoldMinMs) * stress),
          batchMs: batchMs,
          drainGapMs: Math.round(cfg.drainGapMinMs + (cfg.drainGapMaxMs - cfg.drainGapMinMs) * stress)
        };
      }
      function addPressure(gain) {
        pressure = adaptiveClamp(pressure + gain, 0, 1);
        return gain;
      }
      function noteJank(kind, duration, blocking) {
        var at = now();
        decay(at);
        var dur = Number(duration) || 0;
        var block = Number(blocking) || 0;
        var signal = Math.max(block, dur * 0.35);
        if (signal < 35 && dur < 90) return 0;
        if (dur > 0) {
          serviceMs = serviceMs <= 0
            ? dur
            : serviceMs * (1 - cfg.serviceEwmaAlpha) + dur * cfg.serviceEwmaAlpha;
          serviceMs = Math.min(serviceMs, cfg.maxBatchMs);
        }
        var gain = adaptiveClamp(((signal - 30) / 420) * 0.55, 0.02, 0.65);
        return addPressure(gain);
      }
      function noteInputDuration(duration) {
        var dur = Number(duration) || 0;
        if (dur <= 55) return 0;
        var at = now();
        decay(at);
        return addPressure(adaptiveClamp(((dur - 40) / 450) * 0.4, 0.015, 0.5));
      }
      function noteFlushCost(ms) {
        var cost = Number(ms) || 0;
        if (cost <= 8) return 0;
        decay(now());
        return addPressure(adaptiveClamp(((cost - 8) / 180) * 0.25, 0.01, 0.25));
      }
      function noteFrameGap(gap) {
        var value = Number(gap) || 0;
        if (value <= 40) return 0;
        decay(now());
        return addPressure(adaptiveClamp(((value - 34) / 520) * 0.35, 0.01, 0.4));
      }
      function setNodeCount(count) {
        var n = Number(count) || 0;
        var factor = adaptiveClamp((n - cfg.sizeNodesLow) / Math.max(1, cfg.sizeNodesHigh - cfg.sizeNodesLow), 0, 1);
        sizeBias = factor * cfg.sizeBiasMax;
        return sizeBias;
      }
      return {
        config: cfg,
        compute: compute,
        noteJank: noteJank,
        noteInputDuration: noteInputDuration,
        noteFlushCost: noteFlushCost,
        noteFrameGap: noteFrameGap,
        setNodeCount: setNodeCount,
        snapshot: function () { return { pressure: adaptiveRound3(pressure), sizeBias: adaptiveRound3(sizeBias), serviceMs: adaptiveRound3(serviceMs) }; },
        reset: function () { pressure = 0; sizeBias = 0; serviceMs = 0; lastAt = now(); }
      };
    }

    function adaptiveCreateScheduler(options) {
      options = options || {};
      var cfg = Object.assign({}, ADAPTIVE_DEFAULTS, options.config || {});
      var mux = options.mux;
      var deps = options.deps || {};
      var now = deps.now || function () {
        return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function')
          ? performance.now() : Date.now();
      };
      var setT = deps.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
      var clearT = deps.clearTimeout || function (id) { clearTimeout(id); };
      var raf = deps.requestAnimationFrame || function (cb) {
        return (typeof window !== 'undefined' && window.requestAnimationFrame)
          ? window.requestAnimationFrame(cb) : setT(function () { cb(now()); }, 16);
      };
      var cancelRaf = deps.cancelAnimationFrame || function (id) {
        if (typeof window !== 'undefined' && window.cancelAnimationFrame) window.cancelAnimationFrame(id);
        else clearT(id);
      };
      var getWindow = deps.getWindow || function () { return typeof window !== 'undefined' ? window : null; };
      var getDocument = deps.getDocument || function () { return typeof document !== 'undefined' ? document : null; };
      var getPerformance = deps.getPerformance || function () {
        return typeof performance !== 'undefined' ? performance : null;
      };
      var PO = deps.PerformanceObserver
        || (getWindow() && getWindow().PerformanceObserver)
        || (typeof PerformanceObserver !== 'undefined' ? PerformanceObserver : null);
      var encoder = deps.TextEncoder ? new deps.TextEncoder() : (typeof TextEncoder !== 'undefined' ? new TextEncoder() : null);
      var policy = adaptiveCreatePolicy(Object.assign({}, cfg, options.policy || {}), now);
      var generation = options.generation || null;
      var disposed = false;
      var state = {
        installed: false, enabled: false, active: false, monitored: false,
        pending: [], pendingBytes: 0, flushing: false,
        savedReceive: null, savedSend: null, receiveDesc: null, sendDesc: null,
        wrappedReceive: null, wrappedSend: null,
        idleTimer: null, valveTimer: null, batchTimer: null, drainTimer: null, rafId: null,
        sliceRaf: null, sliceTimer: null, sliceReason: null,
        listeners: [], observers: [], unsubGeneration: null,
        lastActivityAt: -Infinity, scrollIntentUntil: -Infinity, lastSizeAt: -Infinity,
        lastRafAt: 0, rafSupported: null, loafSupported: false, fallbackLongTask: false,
        params: policy.compute(now()), endpoints: new Map(), activeTransitions: 0,
        cleanupError: null
      };
      var stats = {
        installed: false, enabled: false, active: false, recovering: false,
        framesIn: 0, chunksIn: 0, deferredFrames: 0, flushedFrames: 0, passthroughFrames: 0,
        barrierFrames: 0, barrierFlushes: 0, malformedFrames: 0, oversizedFrames: 0,
        queueCaps: 0, flushErrors: 0, batches: 0, slices: 0, maxSliceFrames: 0,
        queuedFrames: 0, queuedBytes: 0, maxQueueFrames: 0, maxQueueBytes: 0,
        maxObservedDelayMs: 0, maxSyncFlushMs: 0,
        pinnedExistingStreams: 0, activeTransitions: 0,
        jankEvents: 0, longTaskCount: 0, longTaskMaxMs: 0, longTaskTotalMs: 0,
        loafCount: 0, loafMaxBlockingMs: 0, loafStyleLayoutMs: 0,
        inputEvents: 0, slowInputEvents: 0, inputMaxDurationMs: 0,
        frameSamples: 0, maxFrameGapMs: 0, slowFrameGaps: 0,
        observerCount: 0, loafSupported: false,
        flushesByReason: {}, lastFlushReason: null, lastError: null,
        pressure: 0, sizeBias: 0, serviceMs: 0, stress: 0, mode: 'calm', flushMode: 'all',
        quietMs: state.params.quietMs, maxHoldMs: state.params.maxHoldMs,
        batchMs: state.params.batchMs, drainGapMs: state.params.drainGapMs,
        enabledAt: null, disabledAt: null
      };

      function refreshParams(t) {
        state.params = policy.compute(typeof t === 'number' ? t : now());
        stats.pressure = state.params.pressure;
        stats.sizeBias = state.params.sizeBias;
        stats.serviceMs = state.params.serviceMs;
        stats.stress = state.params.stress;
        stats.mode = state.params.mode;
        stats.quietMs = state.params.quietMs;
        stats.maxHoldMs = state.params.maxHoldMs;
        stats.batchMs = state.params.batchMs;
        stats.drainGapMs = state.params.drainGapMs;
        return state.params;
      }
      function recordFlush(reason, delivered, startedAt, batchLength) {
        if (delivered <= 0) return;
        stats.batches += 1;
        stats.lastFlushReason = reason;
        stats.flushesByReason[reason] = (stats.flushesByReason[reason] || 0) + 1;
        var cost = now() - startedAt;
        if (cost > stats.maxSyncFlushMs) stats.maxSyncFlushMs = Math.round(cost * 10) / 10;
        if (cost > 8) { policy.noteFlushCost(cost); refreshParams(); }
        void batchLength;
      }
      function clearTimer(name) {
        if (state[name] != null) {
          try { clearT(state[name]); } catch (e) { void e; }
          state[name] = null;
        }
      }
      function clearSlice() {
        if (state.sliceRaf != null) {
          try { cancelRaf(state.sliceRaf); } catch (e) { void e; }
          state.sliceRaf = null;
        }
        if (state.sliceTimer != null) {
          try { clearT(state.sliceTimer); } catch (e) { void e; }
          state.sliceTimer = null;
        }
        state.sliceReason = null;
      }
      function clearTimers() {
        clearTimer('idleTimer'); clearTimer('valveTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
        clearSlice();
      }
      function updateSizeBias(force) {
        var t = now();
        if (!force && t - state.lastSizeAt < Math.max(1000, Number(cfg.sizeSampleMs) || 15000)) return;
        state.lastSizeAt = t;
        try {
          var doc = getDocument();
          if (doc && typeof doc.getElementsByTagName === 'function') {
            var count = doc.getElementsByTagName('*').length;
            if (count > 0) policy.setNodeCount(count);
            refreshParams(t);
          }
        } catch (e) { void e; }
      }
      function ensureRaf() {
        if (state.rafId != null || disposed || !state.enabled) return;
        // Only run the frame-gap monitor while deferred frames actually exist.
        // Previously this kept a 60fps rAF loop alive for the whole activity window.
        if (state.pending.length === 0) return;
        state.monitored = true;
        try {
          state.rafId = raf(onRaf);
        } catch (e) {
          state.rafId = null;
          state.monitored = false;
        }
      }
      function stopRafIfIdle() {
        if (state.pending.length > 0 || state.rafId == null) return;
        try { cancelRaf(state.rafId); } catch (e) { void e; }
        state.rafId = null;
        state.monitored = false;
        state.lastRafAt = 0;
      }
      function onRaf(ts) {
        state.rafId = null;
        if (disposed || !state.enabled) { state.monitored = false; return; }
        var t = now();
        if (state.lastRafAt > 0) {
          var gap = t - state.lastRafAt;
          if (gap > 0 && gap < 5000) {
            stats.frameSamples += 1;
            if (gap > stats.maxFrameGapMs) stats.maxFrameGapMs = Math.round(gap * 10) / 10;
            if (gap > 46) {
              stats.slowFrameGaps += 1;
              if (!state.loafSupported) { policy.noteFrameGap(gap); refreshParams(t); }
            }
          }
        }
        state.lastRafAt = t;
        void ts;
        if (state.pending.length > 0) ensureRaf();
        else { state.monitored = false; state.lastRafAt = 0; }
      }
      function handleJank(entry, kind) {
        if (disposed || !state.enabled) return;
        var dur = Number(entry && entry.duration) || 0;
        var blocking = Number(entry && entry.blockingDuration) || 0;
        stats.jankEvents += 1;
        if (dur < 50 && blocking < 50) return;
        stats.longTaskCount += 1;
        stats.longTaskTotalMs += dur;
        if (dur > stats.longTaskMaxMs) stats.longTaskMaxMs = Math.round(dur * 10) / 10;
        if (blocking > stats.loafMaxBlockingMs) stats.loafMaxBlockingMs = Math.round(blocking * 10) / 10;
        if (kind === 'loaf') {
          stats.loafCount += 1;
          var sl = entry && typeof entry.styleAndLayoutStart === 'number' && entry.startTime
            ? Math.max(0, entry.duration - (entry.styleAndLayoutStart - entry.startTime)) : 0;
          if (sl > stats.loafStyleLayoutMs) stats.loafStyleLayoutMs = Math.round(sl * 10) / 10;
        }
        policy.noteJank(kind, dur, blocking);
        refreshParams();
      }
      function handleInputEvent(entry) {
        if (disposed || !state.enabled) return;
        var dur = Number(entry && entry.duration) || 0;
        stats.inputEvents += 1;
        if (dur > stats.inputMaxDurationMs) stats.inputMaxDurationMs = Math.round(dur * 10) / 10;
        if (dur > 55) {
          stats.slowInputEvents += 1;
          policy.noteInputDuration(dur);
          refreshParams();
        }
      }
      function installObservers() {
        if (!PO) return;
        try {
          var loafObserver = new PO(function (list) {
            var entries = list && typeof list.getEntries === 'function' ? list.getEntries() : list;
            for (var i = 0; entries && i < entries.length; i += 1) handleJank(entries[i], 'loaf');
          });
          loafObserver.observe({ type: 'long-animation-frame', buffered: false });
          state.observers.push(loafObserver);
          state.loafSupported = true;
        } catch (eLoaf) { state.loafSupported = false; }
        try {
          var eventObserver = new PO(function (list) {
            var entries = list && typeof list.getEntries === 'function' ? list.getEntries() : list;
            for (var i = 0; entries && i < entries.length; i += 1) handleInputEvent(entries[i]);
          });
          eventObserver.observe({ type: 'event', buffered: false, durationThreshold: 64 });
          state.observers.push(eventObserver);
        } catch (eEvent) { void eEvent; }
        if (!state.loafSupported) {
          try {
            var longObserver = new PO(function (list) {
              var entries = list && typeof list.getEntries === 'function' ? list.getEntries() : list;
              for (var i = 0; entries && i < entries.length; i += 1) handleJank(entries[i], 'longtask');
            });
            longObserver.observe({ type: 'longtask', buffered: false });
            state.observers.push(longObserver);
            state.fallbackLongTask = true;
          } catch (eLong) { void eLong; }
        }
      }
      function installListeners() {
        var win = getWindow();
        var doc = getDocument();
        function listen(target, type, fn) {
          if (!target || typeof target.addEventListener !== 'function') return;
          var options = { capture: true, passive: true };
          target.addEventListener(type, fn, options);
          state.listeners.push({ target: target, type: type, fn: fn, options: options });
        }
        function activity(event) { noteActivity(event); }
        function pointerActivity(event) {
          if (event && event.pointerType === 'mouse' && !event.buttons) return;
          noteActivity(event);
        }
        var direct = ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'pointerdown', 'pointerup', 'click', 'wheel', 'touchstart', 'touchmove'];
        for (var i = 0; i < direct.length; i += 1) listen(win, direct[i], activity);
        listen(win, 'pointermove', pointerActivity);
        listen(doc, 'scroll', function (event) {
          if (now() <= state.scrollIntentUntil) noteActivity(event);
        });
        listen(win, 'pagehide', function () {
          if (disposed) return;
          state.active = false;
          stats.active = false;
          clearTimer('idleTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
          flushAll('pagehide');
          stopRafIfIdle();
        });
        function onVisibility() {
          if (disposed) return;
          var d = getDocument();
          if (!d || d.visibilityState !== 'hidden') return;
          state.active = false;
          stats.active = false;
          clearTimer('idleTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
          flushAll('hidden');
          stopRafIfIdle();
        }
        if (doc) listen(doc, 'visibilitychange', onVisibility);
      }
      function removeListeners() {
        for (var i = 0; i < state.listeners.length; i += 1) {
          var l = state.listeners[i];
          try { l.target.removeEventListener(l.type, l.fn, l.options); } catch (e) { void e; }
        }
        state.listeners = [];
      }
      function installGeneration() {
        if (!generation || typeof generation.subscribe !== 'function') return;
        try {
          state.unsubGeneration = generation.subscribe(function () {
            if (disposed) return;
            flushAll('generation');
            state.endpoints.clear();
          });
        } catch (eGen) { state.unsubGeneration = null; }
      }
      function removeGeneration() {
        if (typeof state.unsubGeneration === 'function') {
          try { state.unsubGeneration(); } catch (e) { void e; }
        }
        state.unsubGeneration = null;
      }
      function armIdle() {
        if (state.idleTimer != null || !state.active || disposed) return;
        var p = refreshParams();
        state.idleTimer = setT(onIdleTimer, Math.max(1, Math.ceil(p.quietMs)));
      }
      function noteActivity(event) {
        if (disposed || !state.enabled) return;
        var t = now();
        var type = event && event.type ? String(event.type) : '';
        if (type === 'keydown' || type === 'wheel' || type === 'touchstart' || type === 'touchmove'
          || type === 'pointerdown' || type === 'pointermove' || type === 'input' || type === 'beforeinput'
          || type === 'compositionstart' || type === 'compositionupdate') {
          state.scrollIntentUntil = t + cfg.pointerScrollIntentMs;
        }
        state.lastActivityAt = t;
        var wasActive = state.active;
        state.active = true;
        stats.active = true;
        if (!wasActive) {
          state.activeTransitions += 1;
          stats.activeTransitions += 1;
          updateSizeBias(false);
          clearTimer('batchTimer');
          clearTimer('drainTimer');
          if (state.pending.length > 0 && state.valveTimer == null) armValve(null);
        }
        armIdle();
        if (state.pending.length > 0) ensureRaf();
      }
      function onIdleTimer() {
        state.idleTimer = null;
        if (disposed || !state.enabled || !state.active) return;
        var t = now();
        var p = refreshParams(t);
        var remaining = state.lastActivityAt + p.quietMs - t;
        if (remaining > 1) {
          state.idleTimer = setT(onIdleTimer, Math.ceil(remaining));
          return;
        }
        state.active = false;
        stats.active = false;
        if (state.pending.length > 0) {
          drainPending('idle');
          if (state.pending.length > 0 && state.sliceRaf == null && state.sliceTimer == null) schedulePendingState();
        } else {
          stopRafIfIdle();
        }
      }
      function armValve(delayOverride) {
        if (disposed || !state.enabled || state.pending.length === 0) return;
        if (state.sliceRaf != null || state.sliceTimer != null) return;
        if (state.valveTimer != null) {
          if (delayOverride == null) return;
          clearTimer('valveTimer');
        }
        var t = now();
        var p = refreshParams(t);
        var delay = delayOverride != null
          ? delayOverride
          : (state.pending[0].at + p.maxHoldMs - t);
        delay = Math.max(1, Math.ceil(delay));
        state.valveTimer = setT(onValveTimer, delay);
      }
      function onValveTimer() {
        state.valveTimer = null;
        if (disposed || !state.enabled || state.pending.length === 0) return;
        refreshParams();
        drainPending('max-age');
        if (state.pending.length > 0 && state.sliceRaf == null && state.sliceTimer == null) schedulePendingState();
      }
      function onBatchTimer() {
        state.batchTimer = null;
        if (disposed || !state.enabled || state.active || state.pending.length === 0) return;
        refreshParams();
        drainPending('batch');
      }
      function scheduleDrain(delay) {
        if (disposed || !state.enabled || state.active || state.pending.length === 0) return;
        if (state.drainTimer != null) return;
        state.drainTimer = setT(onDrainTimer, Math.max(1, Math.ceil(delay)));
      }
      function onDrainTimer() {
        state.drainTimer = null;
        if (disposed || !state.enabled || state.active || state.pending.length === 0) return;
        refreshParams();
        drainPending('drain');
      }
      function schedulePendingState() {
        if (!state.enabled || disposed) return;
        if (state.sliceRaf != null || state.sliceTimer != null) return;
        if (state.pending.length === 0) {
          clearTimer('valveTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
          stats.recovering = false;
          stopRafIfIdle();
          return;
        }
        var p = refreshParams();
        if (state.active) {
          clearTimer('batchTimer'); clearTimer('drainTimer');
          if (state.valveTimer == null) armValve(null);
        } else {
          stats.recovering = true;
          scheduleDrain(p.drainGapMs);
        }
        ensureRaf();
      }
      function pendingBytesOf(list) {
        var sum = 0;
        for (var i = 0; i < list.length; i += 1) sum += list[i].bytes;
        return sum;
      }
      function deliverEntry(entry) {
        state.savedReceive.call(mux, entry.socket, entry.raw);
        stats.flushedFrames += 1;
        var delay = now() - entry.at;
        if (delay > stats.maxObservedDelayMs) stats.maxObservedDelayMs = Math.round(delay * 10) / 10;
      }
      function pendingIsLarge() {
        return state.pending.length > cfg.sliceThresholdFrames
          || state.pendingBytes > cfg.sliceThresholdBytes;
      }
      function scheduleSlice() {
        if (disposed || !state.enabled || state.pending.length === 0) return;
        if (state.sliceRaf != null || state.sliceTimer != null) return;
        var run = function () {
          state.sliceRaf = null;
          state.sliceTimer = null;
          runSlice();
        };
        try {
          var doc = getDocument();
          if (doc && doc.hidden) state.sliceTimer = setT(run, 0);
          else state.sliceRaf = raf(run);
        } catch (e) {
          state.sliceTimer = setT(run, 0);
        }
      }
      // Budgeted drain: deliver at most sliceMaxFrames frames or sliceBudgetMs of
      // synchronous work per rAF-aligned slice, then yield. Order is preserved and
      // the queue remains the single source of truth, so barriers can still flush
      // everything synchronously before themselves.
      function runSlice() {
        if (disposed || !state.enabled || state.flushing || state.pending.length === 0) {
          if (state.pending.length === 0) { stats.recovering = false; stopRafIfIdle(); }
          return 0;
        }
        var reason = state.sliceReason || 'slice';
        var batch = state.pending;
        var startedAt = now();
        var maxFrames = Math.max(1, Math.round(Number(cfg.sliceMaxFrames) || 24));
        var minFrames = Math.min(maxFrames, Math.max(1, Math.round(Number(cfg.sliceMinFrames) || 4)));
        var budgetMs = Math.max(1, Number(cfg.sliceBudgetMs) || 6);
        var delivered = 0;
        var bytes = 0;
        var failed = false;
        state.flushing = true;
        state.sliceReason = null;
        try {
          while (delivered < batch.length) {
            deliverEntry(batch[delivered]);
            bytes += batch[delivered].bytes || 0;
            delivered += 1;
            if (delivered >= minFrames && (delivered >= maxFrames || (now() - startedAt) >= budgetMs)) break;
          }
          recordFlush(reason, delivered, startedAt, batch.length);
        } catch (err) {
          failed = true;
          stats.flushErrors += 1;
          stats.lastError = String(err && err.message ? err.message : err);
        } finally {
          state.flushing = false;
        }
        state.pending = delivered > 0 ? batch.slice(delivered) : batch;
        state.pendingBytes = Math.max(0, state.pendingBytes - bytes);
        stats.slices += 1;
        if (delivered > stats.maxSliceFrames) stats.maxSliceFrames = delivered;
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        stats.recovering = state.pending.length > 0 && !state.active;
        if (state.pending.length > 0 && !failed) {
          state.sliceReason = reason;
          scheduleSlice();
        } else if (state.pending.length > 0) {
          schedulePendingState();
        } else {
          stats.recovering = false;
          stopRafIfIdle();
        }
        return delivered;
      }
      function drainPending(reason) {
        if (pendingIsLarge()) {
          clearTimer('batchTimer'); clearTimer('drainTimer'); clearTimer('valveTimer');
          state.sliceReason = reason;
          scheduleSlice();
          return 0;
        }
        return flushAll(reason);
      }
      function flushAll(reason) {
        clearSlice();
        clearTimer('batchTimer'); clearTimer('drainTimer'); clearTimer('valveTimer');
        if (state.flushing || state.pending.length === 0 || disposed) return 0;
        var batch = state.pending;
        state.pending = [];
        state.pendingBytes = 0;
        state.flushing = true;
        var startedAt = now();
        var delivered = 0;
        try {
          for (var i = 0; i < batch.length; i += 1) {
            deliverEntry(batch[i]);
            delivered += 1;
          }
          recordFlush(reason || 'manual', delivered, startedAt, batch.length);
        } catch (err) {
          stats.flushErrors += 1;
          stats.lastError = String(err && err.message ? err.message : err);
          var rest = batch.slice(delivered);
          if (rest.length > 0) {
            state.pending = rest.concat(state.pending);
            state.pendingBytes += pendingBytesOf(rest);
          }
        } finally {
          state.flushing = false;
        }
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        stats.recovering = state.pending.length > 0 && !state.active;
        if (state.pending.length > 0) schedulePendingState();
        else stopRafIfIdle();
        return delivered;
      }
      function scheduleAfterPartial() {
        if (!state.enabled || disposed) return;
        if (state.pending.length === 0) {
          clearTimer('valveTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
          stats.recovering = false;
          stopRafIfIdle();
          return;
        }
        var p = refreshParams();
        if (state.active) {
          armValve(null);
        } else {
          if (state.batchTimer == null && state.drainTimer == null) {
            state.batchTimer = setT(onBatchTimer, Math.max(4, p.batchMs));
          }
          armValve(null);
        }
        ensureRaf();
      }
      // A barrier only orders its own logical stream. Control/projection frames
      // from other streams must never release a held session stream during input.
      function flushStream(streamId, reason) {
        if (state.flushing || state.pending.length === 0 || disposed) return 0;
        var selected = [];
        var rest = [];
        var selectedBytes = 0;
        for (var i = 0; i < state.pending.length; i += 1) {
          var entry = state.pending[i];
          if (entry.streamId === streamId) {
            selected.push(entry);
            selectedBytes += entry.bytes;
          } else rest.push(entry);
        }
        if (selected.length === 0) return 0;
        clearSlice();
        clearTimer('valveTimer'); clearTimer('batchTimer'); clearTimer('drainTimer');
        state.pending = rest;
        state.pendingBytes = Math.max(0, state.pendingBytes - selectedBytes);
        state.flushing = true;
        var startedAt = now();
        var delivered = 0;
        try {
          for (var j = 0; j < selected.length; j += 1) {
            deliverEntry(selected[j]);
            delivered += 1;
          }
          recordFlush(reason || 'barrier', delivered, startedAt, selected.length);
        } catch (err) {
          stats.flushErrors += 1;
          stats.lastError = String(err && err.message ? err.message : err);
          var restSelected = selected.slice(delivered);
          if (restSelected.length > 0) {
            state.pending = restSelected.concat(state.pending);
            state.pendingBytes += pendingBytesOf(restSelected);
          }
        } finally {
          state.flushing = false;
        }
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        if (state.pending.length > 0) scheduleAfterPartial();
        else stopRafIfIdle();
        return delivered;
      }
      function byteLengthOf(raw) {
        // Accurate UTF-8 byte count for maxBytes/sliceThresholdBytes. Do not use
        // raw.length: it undercounts CJK/emoji by 2-3x and silently relaxes the
        // queue memory caps.
        if (encoder) {
          try { return encoder.encode(raw).byteLength; } catch (e) { /* fall through */ }
        }
        return raw.length * 3; // safe UTF-8 upper bound per UTF-16 code unit
      }
      function deliverBarrier(socket, data, raw, streamId) {
        stats.barrierFrames += 1;
        if (state.pending.length > 0) {
          var flushed = typeof streamId === 'string' ? flushStream(streamId, 'barrier') : flushAll('barrier');
          if (flushed > 0) stats.barrierFlushes += 1;
        }
        if (raw) stats.passthroughFrames += 1;
        return state.savedReceive.call(mux, socket, data);
      }
      function wrappedReceive(socket, data) {
        stats.framesIn += 1;
        if (disposed || !state.enabled || state.flushing || mux.socket !== socket || typeof data !== 'string') {
          return state.savedReceive.call(mux, socket, data);
        }
        // Fast negative filter avoids parsing multi-megabyte snapshots twice.
        if (data.indexOf('"assistant-stream"') < 0) {
          var barrierId = adaptiveExtractStreamId(data);
          if (barrierId === null) stats.malformedFrames += 1;
          return deliverBarrier(socket, data, true, barrierId);
        }
        var outer;
        try {
          outer = JSON.parse(data);
        } catch (eJson) {
          stats.malformedFrames += 1;
          return deliverBarrier(socket, data, true, null);
        }
        if (!adaptiveIsChunkEnvelope(outer)) {
          return deliverBarrier(socket, data, true, typeof outer.streamId === 'string' ? outer.streamId : null);
        }
        var endpoint = state.endpoints.get(outer.streamId);
        if (endpoint !== undefined && endpoint !== ADAPTIVE_FOLLOW) {
          return deliverBarrier(socket, data, true, outer.streamId);
        }
        if (endpoint === undefined) {
          state.endpoints.set(outer.streamId, ADAPTIVE_FOLLOW);
          stats.pinnedExistingStreams += 1;
        }
        stats.chunksIn += 1;
        var t = now();
        if (t - state.lastSizeAt > Math.max(1000, Number(cfg.sizeSampleMs) || 15000)) updateSizeBias(false);
        var p = refreshParams(t);
        if (!state.active && state.pending.length === 0 && !state.flushing && p.batchMs < 4) {
          stats.passthroughFrames += 1;
          return state.savedReceive.call(mux, socket, data);
        }
        var bytes = byteLengthOf(data);
        if (bytes > cfg.maxBytes) {
          if (state.pending.length > 0) flushAll('oversized');
          stats.oversizedFrames += 1;
          stats.passthroughFrames += 1;
          return state.savedReceive.call(mux, socket, data);
        }
        if (state.pending.length >= cfg.maxFrames || state.pendingBytes + bytes > cfg.maxBytes) {
          stats.queueCaps += 1;
          // Large backlogs are sliced across rAF frames instead of one sync burst.
          // Hard caps at 2x maxFrames and 2x maxBytes keep memory bounded under a
          // same-task flood while a sliced drain is pending.
          if (state.sliceRaf != null || state.sliceTimer != null) {
            if (state.pending.length >= cfg.maxFrames * 2
              || state.pendingBytes + bytes > cfg.maxBytes * 2) flushAll('cap-hard');
          } else {
            drainPending('cap');
          }
          if (state.flushing) return state.savedReceive.call(mux, socket, data);
        }
        var wasEmpty = state.pending.length === 0;
        state.pending.push({ socket: socket, raw: data, bytes: bytes, at: t, streamId: outer.streamId });
        state.pendingBytes += bytes;
        stats.deferredFrames += 1;
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        if (state.pending.length > stats.maxQueueFrames) stats.maxQueueFrames = state.pending.length;
        if (state.pendingBytes > stats.maxQueueBytes) stats.maxQueueBytes = state.pendingBytes;
        if (wasEmpty) armValve(null);
        if (state.active) {
          ensureRaf();
        } else {
          if (wasEmpty && state.batchTimer == null && state.drainTimer == null) {
            var delay = p.batchMs >= 4 ? p.batchMs : 1;
            state.batchTimer = setT(onBatchTimer, delay);
          }
          ensureRaf();
        }
        return undefined;
      }
      function wrappedSend(socket, message) {
        if (!disposed && state.enabled && adaptiveIsRecord(message)) {
          if (message.type === 'open' && typeof message.streamId === 'string' && typeof message.endpoint === 'string') {
            state.endpoints.set(message.streamId, message.endpoint);
            if (state.endpoints.size > 256) {
              var keep = state.endpoints.get(message.streamId);
              state.endpoints.clear();
              state.endpoints.set(message.streamId, keep);
            }
          } else if (message.type === 'cancel' && typeof message.streamId === 'string') {
            state.endpoints.delete(message.streamId);
          }
        }
        return state.savedSend.call(mux, socket, message);
      }
      function install() {
        if (disposed || state.installed) return;
        if (!mux || typeof mux !== 'object') throw new Error('adaptive scheduler: remote.streams unavailable');
        if (typeof mux.receive !== 'function' || typeof mux.send !== 'function') {
          throw new Error('adaptive scheduler: mux receive/send runtime shape changed');
        }
        state.savedReceive = mux.receive;
        state.savedSend = mux.send;
        state.receiveDesc = Object.getOwnPropertyDescriptor(mux, 'receive');
        state.sendDesc = Object.getOwnPropertyDescriptor(mux, 'send');
        state.wrappedReceive = wrappedReceive;
        state.wrappedSend = wrappedSend;
        state.installed = true;
        state.enabled = true;
        stats.installed = true;
        stats.enabled = true;
        stats.enabledAt = Math.round(now());
        stats.active = false;
        stats.recovering = false;
        mux.receive = wrappedReceive;
        mux.send = wrappedSend;
        installListeners();
        installObservers();
        installGeneration();
        updateSizeBias(true);
        refreshParams();
      }
      function restore() {
        if (!state.installed) return;
        try {
          if (mux.receive === state.wrappedReceive) {
            if (state.receiveDesc) Object.defineProperty(mux, 'receive', state.receiveDesc);
            else delete mux.receive;
          }
          if (mux.send === state.wrappedSend) {
            if (state.sendDesc) Object.defineProperty(mux, 'send', state.sendDesc);
            else delete mux.send;
          }
        } catch (e) { state.cleanupError = String(e && e.message ? e.message : e); }
        state.wrappedReceive = null;
        state.wrappedSend = null;
        state.receiveDesc = null;
        state.sendDesc = null;
        state.endpoints.clear();
        state.installed = false;
      }
      function dispose(reason) {
        if (disposed) return;
        state.enabled = true;
        if (state.pending.length > 0) flushAll(reason || 'dispose');
        state.active = false;
        stats.active = false;
        clearTimers();
        state.sliceReason = null;
        if (state.rafId != null) {
          try { cancelRaf(state.rafId); } catch (e) { void e; }
          state.rafId = null;
        }
        state.monitored = false;
        removeGeneration();
        removeListeners();
        for (var i = 0; i < state.observers.length; i += 1) {
          try { state.observers[i].disconnect(); } catch (e) { void e; }
        }
        state.observers = [];
        state.enabled = false;
        stats.enabled = false;
        stats.disabledAt = Math.round(now());
        restore();
        disposed = true;
        stats.installed = false;
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        stats.recovering = false;
      }
      function snapshot() {
        stats.active = state.active;
        stats.recovering = state.pending.length > 0 && !state.active;
        stats.queuedFrames = state.pending.length;
        stats.queuedBytes = state.pendingBytes;
        stats.observerCount = state.observers.length;
        stats.loafSupported = state.loafSupported;
        return Object.assign({}, stats, { flushesByReason: Object.assign({}, stats.flushesByReason) });
      }
      return {
        install: install,
        dispose: dispose,
        flush: function (reason) { return flushAll(reason || 'manual'); },
        noteActivity: noteActivity,
        reportJank: function (duration, blocking) {
          var gain = policy.noteJank('manual', duration, blocking);
          refreshParams();
          return gain;
        },
        reportInput: function (duration) {
          var gain = policy.noteInputDuration(duration);
          refreshParams();
          return gain;
        },
        handleGenerationChange: function () { flushAll('generation'); state.endpoints.clear(); },
        snapshot: snapshot,
        get policy() { return policy; },
        _state: state
      };
    }

    // ------------------------------------------------------------------
    // Renderer relief features
    // ------------------------------------------------------------------
    var feat = {
      cfg: loadClientCfg(),
      styleEl: null,
      tagged: [],
      scanTimer: null,
      rafPatched: false,
      nativeRaf: null,
      nativeCancel: null,
      rafQueue: new Map(),
      rafSeq: 1,
      onVisibility: null,
      remote: null,
      adaptive: null,
      adaptiveLastStats: null,
      adaptiveError: null,
      dynamicWarmup: null,
      applied: false
    };
    var RAF_BASE = 0x40000000;

    // ------------------------------------------------------------------
    // Renderer diagnostics (bounded, privacy-free DOM/perf summary only)
    // ------------------------------------------------------------------
    var diag = {
      timer: null,
      longPo: null,
      eventPo: null,
      loafPo: null,
      longCount: 0,
      longTotalMs: 0,
      longMaxMs: 0,
      longtasks: [],
      loafs: [],
      eventStats: {},
      events: [],
      inputProfiles: [],
      activeInput: null,
      mutObserver: null,
      apiStats: null,
      shellAccess: null,
      shellProbe: null,
      probeShellFn: null,
      conv: null,
      sessions: null,
      parts: {},
      listenerLabels: {},
      lastSend: null,
      cycles: 0
    };

    var deep = {
      enabled: false,
      buckets: [],
      addSigs: {}, removeSigs: {}, attrNames: {}, attrSigs: {}, charSigs: {},
      mo: null,
      scrollHandler: null,
      restore: [],
      rafSeq: 0,
      timerSeq: 0,
      rafSamples: [],
      charEvents: [],
      addEvents: [],
      attrEvents: [],
      reactReset: null,
      counters: { mutations: 0, rafCallbacks: 0, timers: 0, layoutCalls: 0, scrollEvents: 0 }
    };

    // Deep instrumentation is a separate opt-in from lightweight diagnostics.
    // It wraps hot layout/timer APIs, so it must never be enabled implicitly.
    var DEEP_DIAGNOSTICS_KEY = 'dsh-mt-perf-win11:deep-diagnostics';
    function deepDiagnosticsEnabled(storage) {
      try {
        return !!(storage && typeof storage.getItem === 'function' && storage.getItem(DEEP_DIAGNOSTICS_KEY) === '1');
      } catch (eDeepStorage) {
        return false;
      }
    }

    function deepBucket() {
      var sec = Math.floor(performance.now() / 1000);
      var last = deep.buckets.length ? deep.buckets[deep.buckets.length - 1] : null;
      if (!last || last.sec !== sec) {
        last = {
          sec: sec,
          mut: { batches: 0, childList: 0, charData: 0, attrs: 0, added: 0, removed: 0, chars: 0 },
          raf: { n: 0, ms: 0, maxMs: 0, slow: 0 },
          timers: { n: 0, ms: 0, maxMs: 0, slow: 0 },
          layout: {},
          layoutMs: 0,
          scroll: 0
        };
        deep.buckets.push(last);
        if (deep.buckets.length > 24) deep.buckets.shift();
      }
      return last;
    }

    function deepSig(node) {
      try {
        if (!node) return '';
        if (node.nodeType === 3) return '#text';
        if (node.nodeType !== 1) return '#' + node.nodeType;
        var tag = String(node.tagName || '').toLowerCase();
        var cls = String(node.getAttribute('class') || '').split(/\s+/)[0];
        return tag + (cls ? '.' + cls.slice(0, 56) : '');
      } catch (e) { return '?'; }
    }

    function deepBump(map, key) {
      if (!key) return;
      if (!map[key]) {
        var keys = Object.keys(map);
        if (keys.length > 160) return;
        map[key] = 0;
      }
      map[key] += 1;
    }

    function deepTop(map, n) {
      var arr = [];
      for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) arr.push([k, map[k]]);
      arr.sort(function (a, b) { return b[1] - a[1]; });
      return arr.slice(0, n || 14);
    }

    function deepNoteLayout(name) {
      if (!deep.enabled) return;
      var b = deepBucket();
      b.layout[name] = (b.layout[name] || 0) + 1;
      deep.counters.layoutCalls += 1;
    }

    function deepNoteRaf(label, site, ms) {
      if (!deep.enabled) return;
      var b = deepBucket();
      b.raf.n += 1;
      b.raf.ms += ms;
      if (ms > b.raf.maxMs) b.raf.maxMs = ms;
      if (ms >= 8) {
        b.raf.slow += 1;
        if (!deep.slowRaf) deep.slowRaf = [];
        if (deep.slowRaf.length < 24) {
          deep.slowRaf.push({ t: Math.round(performance.now()), ms: Math.round(ms * 10) / 10, label: clipText(label || '', 140), site: clipText(site || '', 260) });
        }
      }
      deep.rafSamples.push({ t: Math.round(performance.now()), ms: Math.round(ms * 100) / 100, label: clipText(label || '', 110), site: clipText(site || '', 180) });
      if (deep.rafSamples.length > 80) deep.rafSamples.shift();
      deep.counters.rafCallbacks += 1;
    }

    function deepNoteTimer(kind, delay, label, site, ms) {
      if (!deep.enabled) return;
      var b = deepBucket();
      b.timers.n += 1;
      b.timers.ms += ms;
      if (ms > b.timers.maxMs) b.timers.maxMs = ms;
      if (ms >= 12) {
        b.timers.slow += 1;
        if (!deep.slowTimers) deep.slowTimers = [];
        if (deep.slowTimers.length < 30) {
          deep.slowTimers.push({ t: Math.round(performance.now()), ms: Math.round(ms * 10) / 10, kind: kind, delay: delay, label: clipText(label || '', 120), site: clipText(site || '', 240) });
        }
      }
      deep.counters.timers += 1;
    }

    function deepStack() {
      try { return String(new Error().stack || '').split('\n').slice(3, 8).join(' | '); } catch (e) { return ''; }
    }

    function deepOnMutations(records) {
      if (!deep.enabled) return;
      var b = deepBucket();
      b.mut.batches += 1;
      for (var i = 0; i < records.length; i += 1) {
        var r = records[i];
        deep.counters.mutations += 1;
        if (r.type === 'childList') {
          b.mut.childList += 1;
          b.mut.added += r.addedNodes ? r.addedNodes.length : 0;
          b.mut.removed += r.removedNodes ? r.removedNodes.length : 0;
          var j;
          for (j = 0; r.addedNodes && j < r.addedNodes.length && j < 6; j += 1) {
            var an = r.addedNodes[j];
            deepBump(deep.addSigs, deepSig(an));
            if (an && an.nodeType === 3 && an.data) b.mut.chars += an.data.length;
            try {
              var flowA = an && an.nodeType === 1 && an.closest ? an.closest('[data-chat-flow-kind]') : (r.target && r.target.closest ? r.target.closest('[data-chat-flow-kind]') : null);
              deep.addEvents.push({
                t: Math.round(performance.now()), sig: deepSig(an),
                kind: flowA ? String(flowA.getAttribute('data-chat-flow-kind') || '') : '',
                key: flowA ? String(flowA.getAttribute('data-chat-node-key') || '').slice(-28) : '',
                parent: deepSig(r.target)
              });
              if (deep.addEvents.length > 80) deep.addEvents.shift();
            } catch (eA) { void eA; }
          }
          for (j = 0; r.removedNodes && j < r.removedNodes.length && j < 4; j += 1) deepBump(deep.removeSigs, deepSig(r.removedNodes[j]));
        } else if (r.type === 'characterData') {
          b.mut.charData += 1;
          if (r.target && r.target.data) b.mut.chars += r.target.data.length;
          deepBump(deep.charSigs, r.target && r.target.parentElement ? deepSig(r.target.parentElement) : '#text');
          try {
            var ce = r.target && r.target.parentElement;
            var flowC = ce && ce.closest ? ce.closest('[data-chat-flow-kind]') : null;
            deep.charEvents.push({
              t: Math.round(performance.now()), len: r.target && r.target.data ? r.target.data.length : 0,
              sig: deepSig(ce), parent: deepSig(ce && ce.parentElement),
              kind: flowC ? String(flowC.getAttribute('data-chat-flow-kind') || '') : '',
              key: flowC ? String(flowC.getAttribute('data-chat-node-key') || '').slice(-28) : '',
              inRunning: !!(ce && ce.closest('[data-chat-running]'))
            });
            if (deep.charEvents.length > 80) deep.charEvents.shift();
          } catch (eC) { void eC; }
        } else if (r.type === 'attributes') {
          b.mut.attrs += 1;
          deepBump(deep.attrNames, r.attributeName || '?');
          deepBump(deep.attrSigs, deepSig(r.target));
          if (r.attributeName === 'hidden') {
            try {
              var flowH = r.target && r.target.closest ? r.target.closest('[data-chat-flow-kind]') : null;
              deep.attrEvents.push({
                t: Math.round(performance.now()), sig: deepSig(r.target), attr: 'hidden',
                nowHidden: r.target ? r.target.hasAttribute('hidden') : null,
                kind: flowH ? String(flowH.getAttribute('data-chat-flow-kind') || '') : '',
                key: flowH ? String(flowH.getAttribute('data-chat-node-key') || '').slice(-28) : ''
              });
              if (deep.attrEvents.length > 80) deep.attrEvents.shift();
            } catch (eH) { void eH; }
          }
        }
      }
    }

    function installDeepProbe() {
      if (deep.enabled) return;
      deep.enabled = true;
      try {
        deep.mo = new MutationObserver(deepOnMutations);
        deep.mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      } catch (eMo) { void eMo; }
      try {
        deep.scrollHandler = function (ev) {
          if (!deep.enabled) return;
          deepBucket().scroll += 1;
          deep.counters.scrollEvents += 1;
        };
        document.addEventListener('scroll', deep.scrollHandler, true);
      } catch (eSc) { void eSc; }
      // Layout-read APIs: count invocations per second, keep original behavior.
      try {
        var elProto = Element.prototype;
        ['getBoundingClientRect', 'getClientRects', 'scrollIntoView'].forEach(function (name) {
          var orig = elProto[name];
          if (typeof orig !== 'function') return;
          elProto[name] = function () {
            deepNoteLayout(name);
            return orig.apply(this, arguments);
          };
          deep.restore.push(function () { elProto[name] = orig; });
        });
      } catch (eL1) { void eL1; }
      try {
        var elProto2 = Element.prototype;
        ['scrollTop', 'scrollHeight', 'scrollWidth', 'clientHeight', 'clientWidth', 'offsetHeight', 'offsetWidth'].forEach(function (name) {
          var desc = Object.getOwnPropertyDescriptor(elProto2, name);
          if (!desc || !desc.configurable) return;
          var wrappedDesc = { configurable: true, enumerable: desc.enumerable };
          if (desc.get) wrappedDesc.get = function () { deepNoteLayout(name + ':get'); return desc.get.call(this); };
          if (desc.set) wrappedDesc.set = function (v) { deepNoteLayout(name + ':set'); return desc.set.call(this, v); };
          Object.defineProperty(elProto2, name, wrappedDesc);
          deep.restore.push(function () { Object.defineProperty(elProto2, name, desc); });
        });
      } catch (eL2) { void eL2; }
      try {
        var origGcs = window.getComputedStyle;
        if (typeof origGcs === 'function') {
          window.getComputedStyle = function () {
            deepNoteLayout('getComputedStyle');
            return origGcs.apply(this, arguments);
          };
          deep.restore.push(function () { window.getComputedStyle = origGcs; });
        }
      } catch (eL3) { void eL3; }
      // Timer callbacks: yields a list of slow callbacks with call sites.
      try {
        var origSetTimeout = window.setTimeout;
        var origSetInterval = window.setInterval;
        var wrapTimer = function (kind, orig) {
          return function (fn, delay) {
            if (typeof fn !== 'function') return orig.apply(window, arguments);
            var rest = Array.prototype.slice.call(arguments, 2);
            deep.timerSeq += 1;
            var label = (fn.name || clipText(String(fn), 120)).replace(/\s+/g, ' ');
            var site = deep.timerSeq % 6 === 0 ? deepStack() : '';
            var wrapped = function () {
              if (!deep.enabled) return fn.apply(this, arguments);
              var t0 = performance.now();
              try { return fn.apply(this, arguments); }
              finally { deepNoteTimer(kind, Number(delay) || 0, label, site, performance.now() - t0); }
            };
            return orig.apply(window, [wrapped, delay].concat(rest));
          };
        };
        window.setTimeout = wrapTimer('timeout', origSetTimeout);
        window.setInterval = wrapTimer('interval', origSetInterval);
        deep.restore.push(function () { window.setTimeout = origSetTimeout; window.setInterval = origSetInterval; });
      } catch (eT) { void eT; }
    }

    function uninstallDeepProbe() {
      if (!deep.enabled) return;
      deep.enabled = false;
      try { if (deep.mo) deep.mo.disconnect(); } catch (e1) { void e1; }
      deep.mo = null;
      try { if (deep.scrollHandler) document.removeEventListener('scroll', deep.scrollHandler, true); } catch (e2) { void e2; }
      deep.scrollHandler = null;
      for (var i = deep.restore.length - 1; i >= 0; i -= 1) { try { deep.restore[i](); } catch (e3) { void e3; } }
      deep.restore = [];
    }

    function deepResetWindow() {
      var out = { buckets: deep.buckets.slice(), counters: Object.assign({}, deep.counters) };
      deep.buckets = [];
      return out;
    }

    function deepReport() {
      var snap = deep.buckets.slice(-16);
      var out = {
        enabled: deep.enabled,
        buckets: snap,
        topAdded: deepTop(deep.addSigs, 16),
        topRemoved: deepTop(deep.removeSigs, 8),
        topAttrNames: deepTop(deep.attrNames, 12),
        topAttrSigs: deepTop(deep.attrSigs, 16),
        topCharSigs: deepTop(deep.charSigs, 12),
        slowRaf: (deep.slowRaf || []).slice(-12),
        rafSamples: deep.rafSamples.slice(-40),
        slowTimers: (deep.slowTimers || []).slice(-18),
        counters: Object.assign({}, deep.counters),
        charEvents: deep.charEvents.slice(-40),
        addEvents: deep.addEvents.slice(-40),
        attrEvents: deep.attrEvents.slice(-40),
        domState: deepDomState()
      };
      deep.slowRaf = [];
      deep.slowTimers = [];
      return out;
    }

    function deepDomState() {
      var out = {};
      function q(sel) { try { return document.querySelectorAll(sel).length; } catch (e) { return -1; } }
      try {
        out.flowItems = q('[class*="V4vHZW_flowItem"]');
        out.flowHidden = q('[class*="V4vHZW_flowItem"][hidden]');
        out.flowMotionAttr = q('[data-chat-motion]');
        out.flowCollapsing = q('[data-chat-motion="collapse"]');
        out.flowRevealing = q('[data-chat-motion="reveal"]');
        out.flowInlineAnimated = q('[class*="V4vHZW_flowItem"][style*="height"],[class*="V4vHZW_flowItem"][style*="margin-top"],[class*="V4vHZW_flowItem"][style*="translate"]');
        out.turnProcessMembers = q('[data-turn-process-member]');
        out.turnProcessHidden = q('[data-turn-process-hidden]');
        out.shimmerRows = q('[class*="dsh-row-shimmer"],[class*="row-shimmer"]');
        out.shimmerSpans = q('[class*="_0KdI3W_sweep"],[class*="_0KdI3W_content"]');
        out.beads = q('[class*="bHt3XG_bead"]');
        out.dockStrip = q('[class*="qBtc6G_stripTabs"]');
        out.qinglanBadges = q('.ql-badge');
        out.totalAnims = 0;
        out.runningAnims = 0;
        var names = {};
        var anims = document.getAnimations ? document.getAnimations() : [];
        out.totalAnims = anims.length;
        for (var i = 0; i < anims.length; i += 1) {
          var a = anims[i];
          var play = a.playState || '';
          if (play === 'running') out.runningAnims += 1;
          var nm = (a.animationName || (a.effect && a.effect.target && a.effect.target.tagName) || 'css?' );
          var key = String(a.animationName || ('anim:' + (a.effect && a.effect.target ? String(a.effect.target.className || a.effect.target.tagName).slice(0, 40) : '?')));
          names[key] = (names[key] || 0) + 1;
        }
        out.animNames = names;
        out.reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        out.styleRules = 0;
        try {
          for (var s = 0; s < document.styleSheets.length; s += 1) {
            var rules = document.styleSheets[s].cssRules;
            if (rules) out.styleRules += rules.length;
            if (out.styleRules > 20000) break;
          }
        } catch (eRules) { out.styleRules = -1; }
        out.motionAncestors = [];
        var ma = document.querySelectorAll('[data-chat-motion]');
        for (var m = 0; m < ma.length && m < 5; m += 1) {
          out.motionAncestors.push({ tag: ma[m].tagName, cls: clipText(String(ma[m].getAttribute('class') || ''), 80), val: String(ma[m].getAttribute('data-chat-motion') || '') });
        }
        var streamEls = [];
        var se = document.querySelectorAll('[data-streaming="true"],[data-streaming]');
        for (var si = 0; si < se.length && si < 12; si += 1) {
          var sn = se[si];
          streamEls.push({ tag: sn.tagName, cls: clipText(String(sn.getAttribute('class') || ''), 90), val: String(sn.getAttribute('data-streaming') || ''), sig: deepSig(sn) });
        }
        out.streamingEls = streamEls;
        var flowAll = document.querySelectorAll('[class*="V4vHZW_flowItem"]');
        var flowList = [];
        var descHidden = 0, descVisible = 0, textHidden = 0, textVisible = 0;
        for (var fi = 0; fi < flowAll.length; fi += 1) {
          var fe = flowAll[fi];
          var fh = fe.hasAttribute('hidden');
          var fd = fe.getElementsByTagName('*').length;
          var tk = '';
          try { tk = String(fe.getAttribute('data-chat-flow-kind') || ''); } catch (eFk) { void eFk; }
          if (fh) { descHidden += fd; textHidden += (fe.textContent || '').length; }
          else { descVisible += fd; textVisible += (fe.textContent || '').length; }
          flowList.push({ i: fi, d: fd, h: fh ? 1 : 0, k: tk,
            k2: String(fe.getAttribute('data-chat-node-key') || '').slice(-22),
            p: fe.getAttribute('data-turn-process-member') ? 1 : 0,
            r: fe.getAttribute('data-chat-flow-kind') === 'turn-process' ? 1 : 0 });
        }
        flowList.sort(function (a, b) { return b.d - a.d; });
        out.flowDescVisible = descVisible;
        out.flowDescHidden = descHidden;
        out.flowTextVisible = textVisible;
        out.flowTextHidden = textHidden;
        out.flowLargest = flowList.slice(0, 14);
        out.react = deepReactInfo();
      } catch (eDom) { out.error = String(eDom && eDom.message ? eDom.message : eDom); }
      return out;
    }

    function deepReactInfo() {
      var out = {
        reactVersion: (typeof React !== 'undefined' && React && React.version) || null,
        hook: null,
        rootKeys: [],
        totalFibers: 0,
        byTag: {},
        topTypes: []
      };
      try {
        var hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
        out.hook = hook ? { keys: Object.keys(hook).slice(0, 20), renderers: hook.renderers ? hook.renderers.size || Object.keys(hook.renderers).length : null } : null;
        var rootEl = document.getElementById('root');
        if (!rootEl) return out;
        var keys = Object.keys(rootEl);
        out.rootKeys = keys.filter(function (k) { return k.indexOf('__react') === 0; }).slice(0, 8);
        var fk = keys.filter(function (k) { return k.indexOf('__reactContainer$') === 0; })[0];
        if (!fk) return out;
        var cur = rootEl[fk];
        var start = cur && cur.current ? cur.current : cur;
        if (!start || typeof start !== 'object') return out;
        var counts = {};
        var rendered = {};
        var performedTotal = 0;
        var stack = [start];
        var guard = 0;
        while (stack.length && guard < 250000) {
          guard += 1;
          var f = stack.pop();
          if (!f || typeof f !== 'object') continue;
          out.totalFibers += 1;
          var tag = f.tag;
          out.byTag[tag] = (out.byTag[tag] || 0) + 1;
          var t = f.elementType || f.type;
          var name = '';
          if (typeof t === 'string') name = 'host:' + t;
          else if (typeof t === 'function') name = (t.displayName || t.name || 'fn');
          else if (t && typeof t === 'object') {
            var sym = String(t.$$typeof || '');
            if (sym.indexOf('memo') >= 0) { var inner = t.type; name = 'memo:' + (typeof inner === 'function' ? (inner.displayName || inner.name || 'fn') : typeof inner === 'string' ? inner : '?'); }
            else if (t.render) name = 'fwd:' + (t.render.displayName || t.render.name || 'fn');
            else name = 'obj:' + (t.displayName || '?');
          } else if (f.tag === 6) name = '#text';
          else name = 'tag:' + tag;
          if (name) counts[name] = (counts[name] || 0) + 1;
          if ((typeof f.flags === 'number') && (f.flags & 1)) {
            performedTotal += 1;
            if (name) rendered[name] = (rendered[name] || 0) + 1;
          }
          if (f.sibling) stack.push(f.sibling);
          if (f.child) stack.push(f.child);
        }
        var arr = Object.keys(counts).map(function (k) { return [k, counts[k]]; });
        arr.sort(function (a, b) { return b[1] - a[1]; });
        out.topTypes = arr.slice(0, 40);
        var rarr = Object.keys(rendered).map(function (k) { return [k, rendered[k]]; });
        rarr.sort(function (a, b) { return b[1] - a[1]; });
        out.performedTotal = performedTotal;
        out.performedTop = rarr.slice(0, 40);
      } catch (eR) { out.error = String(eR && eR.message ? eR.message : eR); }
      return out;
    }

    function deepClearPerformed() {
      var rootEl = document.getElementById('root');
      if (!rootEl) return { error: 'no root' };
      var keys = Object.keys(rootEl);
      var fk = keys.filter(function (k) { return k.indexOf('__reactContainer$') === 0; })[0];
      if (!fk) return { error: 'no react container' };
      var cur = rootEl[fk];
      var start = cur && cur.current ? cur.current : cur;
      if (!start || typeof start !== 'object') return { error: 'no fiber root' };
      var stack = [start];
      var visited = 0, cleared = 0, guard = 0;
      while (stack.length && guard < 250000) {
        guard += 1;
        var f = stack.pop();
        if (!f || typeof f !== 'object') continue;
        visited += 1;
        if (typeof f.flags === 'number' && (f.flags & 1)) { f.flags = f.flags & ~1; cleared += 1; }
        if (f.alternate && typeof f.alternate.flags === 'number' && (f.alternate.flags & 1)) {
          f.alternate.flags = f.alternate.flags & ~1;
        }
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
      return { at: Math.round(performance.now()), visited: visited, cleared: cleared };
    }

    function clipText(value, max) {
      var s = value === null || value === undefined ? '' : String(value);
      return s.length > max ? s.slice(0, max) + '…' : s;
    }

    function recordEventEntry(entry) {
      var name = entry.name || 'unknown';
      var d = Number(entry.duration) || 0;
      var st = diag.eventStats[name];
      if (!st) st = diag.eventStats[name] = { count: 0, totalMs: 0, maxMs: 0, over50: 0, over100: 0 };
      st.count += 1;
      st.totalMs += d;
      if (d > st.maxMs) st.maxMs = d;
      if (d >= 50) st.over50 += 1;
      if (d >= 100) st.over100 += 1;
      var target = entry.target;
      var targetTag = '';
      var targetCls = '';
      try {
        targetTag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
        targetCls = target && target.getAttribute ? clipText(target.getAttribute('class') || '', 70) : '';
      } catch (e) { void e; }
      diag.events.push({
        at: Math.round(entry.startTime || 0),
        name: name,
        dur: Math.round(d),
        delay: Math.round((entry.processingStart || 0) - (entry.startTime || 0)),
        proc: Math.round((entry.processingEnd || 0) - (entry.processingStart || 0)),
        target: targetTag + (targetCls ? '.' + targetCls.split(/\s+/)[0] : ''),
        interactionId: entry.interactionId || 0
      });
      if (diag.events.length > 30) diag.events.shift();
    }

    function recordPart(name, startedAt) {
      var ms = performance.now() - startedAt;
      var p = diag.parts[name];
      if (!p) p = diag.parts[name] = { count: 0, totalMs: 0, maxMs: 0, lastMs: 0 };
      p.count += 1;
      p.totalMs += ms;
      p.lastMs = ms;
      if (ms > p.maxMs) p.maxMs = ms;
    }

    function installApiStats() {
      var g = window.__dshMtpWin11ApiStats;
      if (!g) {
        g = window.__dshMtpWin11ApiStats = {
          storageSet: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
          storageGet: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
          storageRemove: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
          stringify: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
          parse: { count: 0, totalMs: 0, maxMs: 0, recent: [] },
          wrap: function (owner, name, bucket) {
            var orig;
            try { orig = owner[name]; } catch (e) { return; }
            if (typeof orig !== 'function' || orig.__dshMtpWrapped) return;
            var bucketRef = g[bucket];
            var wrapped = function () {
              var t0 = performance.now();
              try {
                return orig.apply(this, arguments);
              } finally {
                var dt = performance.now() - t0;
                bucketRef.count += 1;
                bucketRef.totalMs += dt;
                if (dt > bucketRef.maxMs) bucketRef.maxMs = dt;
                if (dt >= 1 && bucketRef.recent.length < 20) {
                  bucketRef.recent.push({
                    ms: Math.round(dt * 10) / 10,
                    key: typeof arguments[0] === 'string' ? clipText(arguments[0], 70) : '',
                    size: typeof arguments[1] === 'string' ? arguments[1].length : undefined
                  });
                }
              }
            };
            try { Object.defineProperty(wrapped, '__dshMtpWrapped', { value: true }); } catch (e2) { void e2; }
            try { owner[name] = wrapped; } catch (e3) { /* ignore */ }
          }
        };
        g.wrap(Storage.prototype, 'setItem', 'storageSet');
        g.wrap(Storage.prototype, 'getItem', 'storageGet');
        g.wrap(Storage.prototype, 'removeItem', 'storageRemove');
        g.wrap(JSON, 'stringify', 'stringify');
        g.wrap(JSON, 'parse', 'parse');
      }
      diag.apiStats = g;
    }

    function snapshotApiCounts() {
      var s = diag.apiStats;
      if (!s) return null;
      return {
        set: [s.storageSet.count, s.storageSet.totalMs, s.storageSet.maxMs],
        get: [s.storageGet.count, s.storageGet.totalMs, s.storageGet.maxMs],
        remove: [s.storageRemove.count, s.storageRemove.totalMs, s.storageRemove.maxMs],
        stringify: [s.stringify.count, s.stringify.totalMs, s.stringify.maxMs],
        parse: [s.parse.count, s.parse.totalMs, s.parse.maxMs]
      };
    }

    function finalizeInputProfile() {
      var cur = diag.activeInput;
      if (!cur) return;
      diag.activeInput = null;
      cur.finalizeDelayMs = Math.round((performance.now() - cur.at) * 10) / 10;
      cur.elementsAfter = document.getElementsByTagName('*').length;
      cur.apiAfter = snapshotApiCounts();
      try {
        var endAt = performance.now();
        cur.loafsAfter = diag.loafs.filter(function (x) { return x.at >= cur.at - 50 && x.at <= endAt + 50; }).slice(-6);
        cur.longtasksAfter = diag.longtasks.filter(function (x) { return x.at >= cur.at - 50 && x.at <= endAt + 50; }).slice(-6);
      } catch (eL) { void eL; }
      diag.inputProfiles.push(cur);
      if (diag.inputProfiles.length > 12) diag.inputProfiles.shift();
    }

    var INPUT_EVENTS = ['keydown', 'keypress', 'beforeinput', 'input'];

    function onInputCapture(ev) {
      try {
        if (!ev || INPUT_EVENTS.indexOf(ev.type) < 0) return;
        if (ev.type === 'keydown') {
          if (ev.repeat) return;
          if (diag.activeInput) finalizeInputProfile();
          var keyName = ev.key && ev.key.length > 1 ? ev.key : 'char';
          var cur = {
            at: Math.round(performance.now() * 10) / 10,
            key: keyName,
            trusted: ev.isTrusted === true,
            events: [],
            marks: {},
            elementsBefore: document.getElementsByTagName('*').length,
            mut: { childList: 0, characterData: 0, attributes: 0, added: 0, removed: 0, batches: 0 },
            apiBefore: snapshotApiCounts()
          };
          if (diag.mutObserver) {
            try {
              var pending = diag.mutObserver.takeRecords();
              if (pending.length) onMutationRecords(pending);
            } catch (eM) { void eM; }
          }
          cur.apiBefore = snapshotApiCounts();
          diag.activeInput = cur;
          cur.bubbleAt = null;
          cur.timer = window.setTimeout(finalizeInputProfile, 450);
          window.setTimeout(function () {
            if (cur.marks.task0 === undefined) cur.marks.task0 = Math.round((performance.now() - cur.at) * 10) / 10;
          }, 0);
          try {
            requestAnimationFrame(function () {
              if (cur.marks.raf1 === undefined) cur.marks.raf1 = Math.round((performance.now() - cur.at) * 10) / 10;
            });
          } catch (eR) { void eR; }
        }
        if (!diag.activeInput) return;
        var now = Math.round((performance.now() - diag.activeInput.at) * 10) / 10;
        var rec = { type: ev.type, cap: now, trusted: ev.isTrusted === true };
        diag.activeInput.events.push(rec);
        diag.activeInput.lastCapture = rec;
      } catch (e) { void e; }
    }

    function onInputBubble(ev) {
      try {
        if (!ev || INPUT_EVENTS.indexOf(ev.type) < 0 || !diag.activeInput) return;
        var now = Math.round((performance.now() - diag.activeInput.at) * 10) / 10;
        var targetRec = null;
        for (var i = diag.activeInput.events.length - 1; i >= 0; i -= 1) {
          var r = diag.activeInput.events[i];
          if (r.type === ev.type && r.bub === undefined) { targetRec = r; break; }
        }
        if (targetRec) {
          targetRec.bub = now;
          targetRec.handlerMs = Math.round((now - targetRec.cap) * 10) / 10;
        }
        if (ev.type === 'keydown' && diag.activeInput.bubbleAt === null) {
          diag.activeInput.bubbleAt = Math.round(performance.now() * 10) / 10;
          diag.activeInput.bubbleMs = Math.round((diag.activeInput.bubbleAt - diag.activeInput.at) * 10) / 10;
        }
      } catch (e) { void e; }
    }

    function onMutationRecords(records) {
      var cur = diag.activeInput;
      if (!cur) return;
      cur.mut.batches += 1;
      for (var i = 0; i < records.length; i += 1) {
        var r = records[i];
        if (r.type === 'childList') {
          cur.mut.childList += 1;
          cur.mut.added += r.addedNodes ? r.addedNodes.length : 0;
          cur.mut.removed += r.removedNodes ? r.removedNodes.length : 0;
        } else if (r.type === 'characterData') cur.mut.characterData += 1;
        else if (r.type === 'attributes') cur.mut.attributes += 1;
      }
    }

    function domInfo(el) {
      var info = { tag: '', cls: '', id: '', kids: 0 };
      if (!el) return info;
      try {
        info.tag = String(el.tagName || '').toLowerCase();
        info.cls = clipText(el.getAttribute('class') || '', 140);
        info.id = clipText(el.id || '', 80);
        info.kids = el.children ? el.children.length : 0;
        var r = el.getBoundingClientRect();
        info.rect = [Math.round(r.width), Math.round(r.height)];
        info.scroll = [Math.round(el.scrollTop || 0), Math.round(el.scrollHeight || 0), Math.round(el.clientHeight || 0)];
        var cs = window.getComputedStyle(el);
        info.cv = cs.contentVisibility || '';
        info.overflowY = cs.overflowY || '';
        info.display = cs.display || '';
        var attrs = [];
        for (var i = 0; i < el.attributes.length && i < 8; i += 1) {
          attrs.push(el.attributes[i].name + '=' + clipText(el.attributes[i].value, 70));
        }
        info.attrs = attrs;
      } catch (e) { void e; }
      return info;
    }

    function collectDomSummary() {
      var out = {
        totalElements: document.getElementsByTagName('*').length,
        htmlChildren: document.documentElement && document.documentElement.children ? document.documentElement.children.length : 0,
        bodyChildren: document.body && document.body.children ? document.body.children.length : 0,
        htmlAttrs: [],
        bodyAttrs: [],
        topLevel: [],
        cvLists: document.getElementsByClassName(CV_CLASS).length,
        busy: 0,
        streaming: 0,
        roots: [],
        tagged: [],
        streamingNodes: [],
        chain: [],
        animations: null,
        media: [],
        storageKeys: []
      };
      try {
        for (var ha = 0; ha < document.documentElement.attributes.length; ha += 1) {
          out.htmlAttrs.push(document.documentElement.attributes[ha].name + '=' + clipText(document.documentElement.attributes[ha].value, 70));
        }
        for (var ba = 0; ba < document.body.attributes.length; ba += 1) {
          out.bodyAttrs.push(document.body.attributes[ba].name + '=' + clipText(document.body.attributes[ba].value, 70));
        }
        for (var bc = 0; bc < document.body.children.length && bc < 12; bc += 1) out.topLevel.push(domInfo(document.body.children[bc]));
      } catch (e0) { void e0; }
      try { out.busy = document.querySelectorAll('[aria-busy="true"]').length; } catch (e) { void e; }
      try { out.streaming = document.querySelectorAll('[data-streaming="true"]').length; } catch (e) { void e; }
      var selectors = [
        '[data-slot="conversation.session"]',
        '[data-slot="conversation.messages"]',
        '[class*="scrollBody"]',
        '[class*="viewArea"]',
        '[class*="scroll"]',
        '[role="log"]'
      ];
      for (var s = 0; s < selectors.length; s += 1) {
        var found;
        try { found = document.querySelectorAll(selectors[s]); } catch (e) { found = []; }
        if (!found.length) continue;
        var entry = { sel: selectors[s], count: found.length, sample: [] };
        var limit = Math.min(found.length, 4);
        for (var j = 0; j < limit; j += 1) entry.sample.push(domInfo(found[j]));
        out.roots.push(entry);
      }
      for (var t = 0; t < feat.tagged.length && t < 8; t += 1) {
        var el = feat.tagged[t];
        var ti = domInfo(el);
        ti.varCis = clipText(el.style.getPropertyValue(CV_VAR), 20);
        if (el.children && el.children.length) {
          var idx = [0, 1, Math.max(0, Math.floor(el.children.length / 2)), el.children.length - 2, el.children.length - 1];
          ti.childSamples = [];
          for (var c = 0; c < idx.length; c += 1) {
            var ci = idx[c];
            if (ci >= 0 && ci < el.children.length) {
              var sample = domInfo(el.children[ci]);
              sample.index = ci;
              ti.childSamples.push(sample);
            }
          }
        }
        out.tagged.push(ti);
      }
      try {
        var chainEl = document.querySelector('[class*="scrollBody"]');
        for (var depth = 0; chainEl && depth < 14; depth += 1) {
          var ci = domInfo(chainEl);
          ci.depth = depth;
          ci.totalDesc = chainEl.getElementsByTagName('*').length;
          ci.childBrief = [];
          var childLimit = Math.min(chainEl.children.length, 12);
          for (var cb = 0; cb < childLimit; cb += 1) {
            var childEl = chainEl.children[cb];
            var cr = null;
            try { cr = childEl.getBoundingClientRect(); } catch (eBrief) { cr = null; }
            ci.childBrief.push({
              tag: String(childEl.tagName || '').toLowerCase(),
              cls: clipText(childEl.getAttribute('class') || '', 100),
              kids: childEl.children ? childEl.children.length : 0,
              desc: cb < 4 ? childEl.getElementsByTagName('*').length : -1,
              rect: cr ? [Math.round(cr.width), Math.round(cr.height)] : null
            });
          }
          out.chain.push(ci);
          if (chainEl.children.length > 30) break;
          var nextEl = null;
          var nextDesc = -1;
          for (var nc = 0; nc < chainEl.children.length; nc += 1) {
            var cand = chainEl.children[nc];
            var dc = cand.getElementsByTagName('*').length;
            if (dc > nextDesc) { nextDesc = dc; nextEl = cand; }
          }
          if (!nextEl) break;
          chainEl = nextEl;
        }
      } catch (eChain) { void eChain; }
      try {
        var busyNodes = document.querySelectorAll('[aria-busy="true"],[data-streaming="true"]');
        for (var b = 0; b < busyNodes.length && b < 6; b += 1) out.streamingNodes.push(domInfo(busyNodes[b]));
      } catch (e2) { void e2; }
      try {
        if (typeof document.getAnimations === 'function') {
          var anims = document.getAnimations();
          var animItems = [];
          for (var an = 0; an < anims.length && an < 24; an += 1) {
            var a = anims[an];
            var ae = null;
            try { ae = a.effect; } catch (e3) { void e3; }
            var timing = null;
            try { timing = ae && ae.getTiming ? ae.getTiming() : null; } catch (e4) { void e4; }
            var at = null;
            try { at = ae && ae.target ? domInfo(ae.target) : null; } catch (e5) { void e5; }
            animItems.push({
              name: clipText(a.animationName || a.transitionProperty || '', 60),
              state: a.playState || '',
              dur: timing ? timing.duration : null,
              iterations: timing ? timing.iterations : null,
              target: at && at.tag ? at.tag + (at.cls ? '.' + at.cls.split(/\s+/)[0] : '') : ''
            });
          }
          out.animations = { count: anims.length, items: animItems };
        }
      } catch (e6) { void e6; }
      try {
        var mels = document.querySelectorAll('video,canvas,audio,iframe');
        for (var mi = 0; mi < mels.length && mi < 20; mi += 1) {
          var m = mels[mi];
          var mr = null;
          try { mr = m.getBoundingClientRect(); } catch (e7) { mr = null; }
          out.media.push({
            tag: String(m.tagName || '').toLowerCase(),
            cls: clipText(m.getAttribute('class') || '', 100),
            id: clipText(m.id || '', 60),
            rect: mr ? [Math.round(mr.width), Math.round(mr.height)] : null,
            paused: typeof m.paused === 'boolean' ? m.paused : null,
            readyState: typeof m.readyState === 'number' ? m.readyState : null,
            src: clipText(String(m.currentSrc || m.src || '').split('/').pop(), 100)
          });
        }
      } catch (e8) { void e8; }
      try {
        for (var sk = 0; sk < localStorage.length && sk < 60; sk += 1) out.storageKeys.push(clipText(localStorage.key(sk) || '', 120));
      } catch (e9) { void e9; }
      return out;
    }

    function lightDomCounters() {
      var out = {
        totalElements: document.getElementsByTagName('*').length,
        cvLists: document.getElementsByClassName(CV_CLASS).length,
        busy: 0,
        streaming: 0
      };
      try { out.busy = document.querySelectorAll('[aria-busy="true"]').length; } catch (e) { void e; }
      try { out.streaming = document.querySelectorAll('[data-streaming="true"]').length; } catch (e2) { void e2; }
      return out;
    }

    function measureFrames(done) {
      var finished = false;
      var doneOnce = function (result) {
        if (finished) return;
        finished = true;
        try { done(result); } catch (e) { void e; }
      };
      if (document.hidden || typeof window.requestAnimationFrame !== 'function') {
        doneOnce(null);
        return;
      }
      var intervals = [];
      var start = performance.now();
      var last = start;
      var count = 0;
      var raf = window.requestAnimationFrame.bind(window);
      var safety = window.setTimeout(function () {
        doneOnce({ aborted: true, samples: count, durationMs: Math.round(performance.now() - start) });
      }, 3500);
      function finish() {
        window.clearTimeout(safety);
        if (!intervals.length) { doneOnce({ samples: 0, durationMs: 0 }); return; }
        var sorted = intervals.slice().sort(function (a, b) { return a - b; });
        var sum = 0;
        var over33 = 0; var over50 = 0; var over100 = 0;
        for (var i = 0; i < intervals.length; i += 1) {
          var v = intervals[i];
          sum += v;
          if (v >= 33) over33 += 1;
          if (v >= 50) over50 += 1;
          if (v >= 100) over100 += 1;
        }
        var dur = performance.now() - start;
        doneOnce({
          durationMs: Math.round(dur),
          frames: count,
          fps: Math.round((count / Math.max(1, dur)) * 10000) / 10,
          avgMs: Math.round((sum / intervals.length) * 10) / 10,
          p50Ms: Math.round(sorted[Math.floor(sorted.length * 0.5)] * 10) / 10,
          p95Ms: Math.round(sorted[Math.floor(sorted.length * 0.95)] * 10) / 10,
          maxMs: Math.round(sorted[sorted.length - 1] * 10) / 10,
          over33: over33,
          over50: over50,
          over100: over100
        });
      }
      function step() {
        if (finished) return;
        var now = performance.now();
        if (count > 0) intervals.push(now - last);
        last = now;
        count += 1;
        if (now - start >= 1200) { finish(); return; }
        raf(step);
      }
      raf(step);
    }

    function buildClientReport(frames) {
      var streamingNodes = 0;
      try { streamingNodes = document.querySelectorAll('[aria-busy="true"]').length; } catch (e) { void e; }
      var memory = null;
      try {
        if (performance.memory) {
          memory = {
            usedJSHeapMB: Math.round(performance.memory.usedJSHeapSize / 1048576 * 10) / 10,
            totalJSHeapMB: Math.round(performance.memory.totalJSHeapSize / 1048576 * 10) / 10,
            limitMB: Math.round(performance.memory.jsHeapSizeLimit / 1048576 * 10) / 10
          };
        }
      } catch (e2) { void e2; }
      return {
        version: VERSION,
        caps: ['client-reload-v1', 'client-command-v1'],
        sentAt: Date.now(),
        pageUptimeMs: Math.round(performance.now()),
        loc: (function () { try { return { href: String(location.href), origin: String(location.origin), cookie: String(document.cookie || '') }; } catch (eLoc) { return null; } })(),
        hidden: document.hidden,
        visibility: document.visibilityState,
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
        hardwareConcurrency: navigator.hardwareConcurrency || null,
        frames: frames,
        memory: memory,
        longtasks: {
          observed: diag.longCount,
          totalMs: Math.round(diag.longTotalMs),
          maxMs: Math.round(diag.longMaxMs),
          recent: diag.longtasks.slice(-15)
        },
        longAnimationFrames: {
          observed: diag.loafCount || 0,
          recent: diag.loafs.slice(-12)
        },
        eventStats: diag.eventStats,
        events: diag.events.slice(-20),
        inputProfiles: diag.inputProfiles.slice(-8),
        runtimeApi: diag.apiStats ? {
          storageSet: {
            count: diag.apiStats.storageSet.count,
            totalMs: Math.round(diag.apiStats.storageSet.totalMs * 10) / 10,
            maxMs: Math.round(diag.apiStats.storageSet.maxMs * 10) / 10,
            recent: diag.apiStats.storageSet.recent.slice(-8)
          },
          storageGet: {
            count: diag.apiStats.storageGet.count,
            totalMs: Math.round(diag.apiStats.storageGet.totalMs * 10) / 10,
            maxMs: Math.round(diag.apiStats.storageGet.maxMs * 10) / 10
          },
          stringify: {
            count: diag.apiStats.stringify.count,
            totalMs: Math.round(diag.apiStats.stringify.totalMs * 10) / 10,
            maxMs: Math.round(diag.apiStats.stringify.maxMs * 10) / 10,
            recent: diag.apiStats.stringify.recent.slice(-8)
          },
          parse: {
            count: diag.apiStats.parse.count,
            totalMs: Math.round(diag.apiStats.parse.totalMs * 10) / 10,
            maxMs: Math.round(diag.apiStats.parse.maxMs * 10) / 10
          }
        } : null,
        shellAccess: diag.shellAccess,
        shellProbe: diag.shellProbe,
        deferState: diag.deferState || null,
        deferPersist: diag.deferPersist || null,
        debugError: diag.debugError || null,
        stress: diag.stress || null,
        reactReset: diag.reactReset || null,
        services: diag.services || null,
        perfParts: diag.parts,
        listenerLabels: diag.listenerLabels,
        editorInstrumented: diag.editorInstrumented || null,
        domCounters: lightDomCounters(),
        deep: deepReport(),
        dom: diag.cycles === 0 ? collectDomSummary() : undefined,
        plugin: {
          clientCfg: {
            lazyList: !!feat.cfg.lazyList,
            pauseHiddenRaf: !!feat.cfg.pauseHiddenRaf,
            interactiveScheduler: !!feat.cfg.interactiveScheduler
          },
        adaptive: feat.adaptive ? feat.adaptive.snapshot() : (feat.adaptiveLastStats || null),
        adaptiveError: feat.adaptiveError || null,
        adaptiveTest: diag.adaptiveTest || null,
        openSessionState: diag.openSession || null,
        uiWorkspaceReady: !!(diag.uiWorkspace && typeof diag.uiWorkspace.openSession === 'function'),
        uiWorkspaceError: diag.uiWorkspaceError || null,
        rafPatched: !!feat.rafPatched,
          taggedCount: feat.tagged.length,
          streamingNodes: streamingNodes
        },
        lastSend: diag.lastSend,
        cycles: diag.cycles
      };
    }

    function diagCycle() {
      diag.timer = null;
      measureFrames(function (frames) {
        var report;
        try { report = buildClientReport(frames); } catch (e) { report = { version: VERSION, buildError: String(e && e.message ? e.message : e) }; }
        diag.cycles += 1;
        var nextScheduled = false;
        function scheduleNext() {
          if (nextScheduled) return;
          nextScheduled = true;
          if (diag.timer) window.clearTimeout(diag.timer);
          diag.timer = window.setTimeout(diagCycle, 3000);
        }
        try {
          fetch('/api/dsh-mt-perf/client-report', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(report)
          }).then(function (r) {
            diag.lastSend = { status: r.status, at: Date.now() };
            try {
              return r.json().then(function (j) {
                if (j && j.command) {
                  try { applyClientCommand(j.command); } catch (eCmd) { void eCmd; }
                }
                if (j && j.reload) {
                  diag.lastSend.reload = true;
                  window.location.reload();
                }
              }).catch(function () { /* non-JSON response */ });
            } catch (e) { return undefined; }
          }).then(function () {
            scheduleNext();
          }).catch(function (e) {
            diag.lastSend = { error: clipText(e && e.message ? e.message : e, 160), at: Date.now() };
            scheduleNext();
          });
        } catch (e) {
          diag.lastSend = { error: clipText(e && e.message ? e.message : e, 160), at: Date.now() };
          scheduleNext();
        }
        window.setTimeout(scheduleNext, 2500);
      });
    }

    function startDiagnostics() {
      if (diag.timer) return;
      // The deep probe wraps hot layout/timer APIs and captures stacks. It is a
      // separate, explicit opt-in: lightweight diagnostics must never silently
      // turn every layout read or timer into an instrumented call on a large
      // conversation. Enable only for a bounded profiling session with:
      // localStorage['dsh-mt-perf-win11:deep-diagnostics'] = '1'.
      try {
        if (deepDiagnosticsEnabled(window.localStorage)) installDeepProbe();
      } catch (eDeepFlag) { void eDeepFlag; }
      try { installApiStats(); } catch (eApi) { void eApi; }
      try {
        for (var ie = 0; ie < INPUT_EVENTS.length; ie += 1) {
          window.addEventListener(INPUT_EVENTS[ie], onInputCapture, true);
          window.addEventListener(INPUT_EVENTS[ie], onInputBubble, false);
        }
      } catch (eL) { void eL; }
      try {
        if (typeof MutationObserver === 'function') {
          diag.mutObserver = new MutationObserver(onMutationRecords);
          diag.mutObserver.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true
          });
        }
      } catch (eMo) { void eMo; }
      try {
        if (typeof PerformanceObserver === 'function') {
          diag.longPo = new PerformanceObserver(function (list) {
            var entries = list.getEntries();
            for (var i = 0; i < entries.length; i += 1) {
              var d = Number(entries[i].duration) || 0;
              diag.longCount += 1;
              diag.longTotalMs += d;
              if (d > diag.longMaxMs) diag.longMaxMs = d;
              diag.longtasks.push({ at: Math.round(entries[i].startTime), dur: Math.round(d) });
              if (diag.longtasks.length > 20) diag.longtasks.shift();
            }
          });
          diag.longPo.observe({ entryTypes: ['longtask'] });
        }
      } catch (e) { void e; }
      try {
        if (typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes && PerformanceObserver.supportedEntryTypes.indexOf('event') >= 0) {
          diag.eventPo = new PerformanceObserver(function (list) {
            var entries = list.getEntries();
            for (var i = 0; i < entries.length; i += 1) recordEventEntry(entries[i]);
          });
          try { diag.eventPo.observe({ type: 'event', buffered: true, durationThreshold: 16 }); }
          catch (e1) { diag.eventPo.observe({ entryTypes: ['event'] }); }
        }
      } catch (e) { void e; }
      try {
        if (typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes && PerformanceObserver.supportedEntryTypes.indexOf('long-animation-frame') >= 0) {
          diag.loafPo = new PerformanceObserver(function (list) {
            var entries = list.getEntries();
            for (var i = 0; i < entries.length; i += 1) {
              var en = entries[i];
              diag.loafCount = (diag.loafCount || 0) + 1;
              var scripts = [];
              try {
                var scriptList = en.scripts || [];
                for (var j = 0; j < scriptList.length && j < 8; j += 1) {
                  var s = scriptList[j];
                  var src = String(s.sourceURL || '');
                  scripts.push({
                    src: clipText(src.split('/').pop() || src, 110),
                    fn: clipText(s.sourceFunctionName || s.invoker || '', 80),
                    invoker: clipText(s.invoker || '', 50),
                    dur: Math.round(Number(s.duration) || 0),
                    style: Math.round(Number(s.forcedStyleAndLayoutDuration) || 0),
                    pos: Number(s.sourceCharPosition) || 0
                  });
                }
              } catch (e) { void e; }
              diag.loafs.push({
                at: Math.round(en.startTime || 0),
                dur: Math.round(en.duration || 0),
                blocking: Math.round(en.blockingDuration || 0),
                render: Math.round((en.renderStart || 0) - (en.startTime || 0)),
                styleLayout: Math.round((en.styleAndLayoutStart || 0) - (en.startTime || 0)),
                scripts: scripts
              });
              if (diag.loafs.length > 20) diag.loafs.shift();
            }
          });
          diag.loafPo.observe({ type: 'long-animation-frame', buffered: true });
        }
      } catch (e) { void e; }
      diag.timer = window.setTimeout(diagCycle, 1800);
    }

    function stopDiagnostics() {
      try { uninstallDeepProbe(); } catch (eU) { void eU; }
      if (diag.timer) { window.clearTimeout(diag.timer); diag.timer = null; }
      try {
        for (var ie = 0; ie < INPUT_EVENTS.length; ie += 1) {
          window.removeEventListener(INPUT_EVENTS[ie], onInputCapture, true);
          window.removeEventListener(INPUT_EVENTS[ie], onInputBubble, false);
        }
      } catch (eL) { void eL; }
      try { if (diag.mutObserver) diag.mutObserver.disconnect(); } catch (eMo) { void eMo; }
      diag.mutObserver = null;
      var observers = [diag.longPo, diag.eventPo, diag.loafPo];
      for (var i = 0; i < observers.length; i += 1) {
        try { if (observers[i]) observers[i].disconnect(); } catch (e) { void e; }
      }
      diag.longPo = null; diag.eventPo = null; diag.loafPo = null;
    }

    function applyClientCommand(cmd) {
      if (!cmd || typeof cmd !== 'object') return;
      if (typeof cmd.probeShell === 'string' && typeof diag.probeShellFn === 'function') {
        try { diag.shellProbe = diag.probeShellFn(cmd.probeShell); } catch (eP) { diag.shellProbe = { error: String(eP && eP.message ? eP.message : eP) }; }
      }
      if (cmd.debug && typeof cmd.debug === 'object') {
        try { applyDebugCommand(cmd.debug); } catch (eD) { diag.debugError = String(eD && eD.message ? eD.message : eD); }
      }
      if (cmd.clientCfg && typeof cmd.clientCfg === 'object') {
        var next = Object.assign({}, feat.cfg);
        // 1.0.2: lazyList is retired and cannot be re-enabled at runtime.
        next.lazyList = false;
        if (typeof cmd.clientCfg.pauseHiddenRaf === 'boolean') next.pauseHiddenRaf = cmd.clientCfg.pauseHiddenRaf;
        if (typeof cmd.clientCfg.interactiveScheduler === 'boolean') next.interactiveScheduler = cmd.clientCfg.interactiveScheduler;
        feat.cfg = next;
        saveClientCfg(next);
        try { applyFeatures(); } catch (e) { void e; }
      }
    }

    function applyDebugCommand(d) {
      if (!d || !diag.conv || !diag.conv.input || typeof diag.conv.input.shell !== 'function') return;
      var sessionId = d.sessionId;
      if (typeof sessionId !== 'string') return;
      var shell = null;
      try {
        shell = diag.conv.input.shell(sessionId);
      } catch (eShellGet) {
        if (typeof d.openSession !== 'string' && !d.adaptiveTest) {
          diag.debugError = String(eShellGet && eShellGet.message ? eShellGet.message : eShellGet);
          return;
        }
      }
      if (typeof d.openSession === 'string' && diag.uiWorkspace && typeof diag.uiWorkspace.openSession === 'function') {
        try {
          diag.uiWorkspace.openSession(d.openSession);
          diag.openSession = { ok: true, id: d.openSession, at: Math.round(performance.now()) };
        } catch (eOpen) {
          diag.openSession = { ok: false, error: String(eOpen && eOpen.message ? eOpen.message : eOpen) };
        }
      }
      if (typeof d.adaptiveEnabled === 'boolean') {
        try {
          var adaptiveNext = Object.assign({}, feat.cfg);
          adaptiveNext.interactiveScheduler = d.adaptiveEnabled;
          feat.cfg = adaptiveNext;
          saveClientCfg(adaptiveNext);
          applyFeatures();
          diag.adaptiveToggle = { enabled: !!feat.cfg.interactiveScheduler, at: Math.round(performance.now()) };
        } catch (eAdaptiveToggle) {
          diag.adaptiveToggle = { error: String(eAdaptiveToggle && eAdaptiveToggle.message ? eAdaptiveToggle.message : eAdaptiveToggle) };
        }
      }
      if (d.adaptiveTest && typeof d.adaptiveTest === 'object') {
        try {
          var at = d.adaptiveTest;
          if (at.action === 'stop') {
            if (diag.adaptiveTestTimer) { window.clearInterval(diag.adaptiveTestTimer); diag.adaptiveTestTimer = null; }
            if (diag.adaptiveTest) diag.adaptiveTest.endedAt = Math.round(performance.now());
            diag.adaptiveTest.stopped = true;
          } else if (at.action === 'flush') {
            if (feat.adaptive) feat.adaptive.flush('manual');
          } else if (at.action === 'activity') {
            if (diag.adaptiveTestTimer) { window.clearInterval(diag.adaptiveTestTimer); diag.adaptiveTestTimer = null; }
            var durationMs = Math.max(100, Math.min(30000, Number(at.durationMs) || 5000));
            var intervalMs = Math.max(16, Math.min(1000, Number(at.intervalMs) || 80));
            var tickCount = 0;
            var testInfo = diag.adaptiveTest = {
              action: 'activity', startedAt: Math.round(performance.now()), durationMs: durationMs,
              intervalMs: intervalMs, fired: 0, endedAt: null, error: null
            };
            diag.adaptiveTestTimer = window.setInterval(function () {
              try {
                // Call the scheduler's own activity input directly. Dispatching a
                // synthetic DOM keydown would also run unrelated app hotkey/render
                // handlers and contaminate the A/B measurement.
                if (feat.adaptive && typeof feat.adaptive.noteActivity === 'function') {
                  feat.adaptive.noteActivity({ type: 'keydown' });
                }
                tickCount += 1;
                testInfo.fired = tickCount;
                if (performance.now() - testInfo.startedAt >= durationMs) {
                  window.clearInterval(diag.adaptiveTestTimer);
                  diag.adaptiveTestTimer = null;
                  testInfo.endedAt = Math.round(performance.now());
                }
              } catch (eTick) {
                testInfo.error = String(eTick && eTick.message ? eTick.message : eTick);
                if (diag.adaptiveTestTimer) window.clearInterval(diag.adaptiveTestTimer);
                diag.adaptiveTestTimer = null;
              }
            }, intervalMs);
          }
        } catch (eAdaptiveTest) {
          diag.adaptiveTest = { error: String(eAdaptiveTest && eAdaptiveTest.message ? eAdaptiveTest.message : eAdaptiveTest) };
        }
      }
      if (!shell) return;
      if (d.probeServices === true) {
        try {
          function svcInfo(obj) {
            if (!obj) return null;
            var proto = Object.getPrototypeOf(obj);
            var out = { keys: Object.keys(obj).slice(0, 60), proto: proto ? Object.getOwnPropertyNames(proto).slice(0, 80) : [] };
            return out;
          }
          var binding = diag.sessions && typeof diag.sessions.binding === 'function' ? diag.sessions.binding(sessionId) : null;
          var session = binding && binding.session ? binding.session : null;
          var as = session && session.assistantStream ? session.assistantStream : null;
          var es = session && session.eventSource ? session.eventSource : null;
          diag.services = {
            conv: svcInfo(diag.conv),
            sessions: svcInfo(diag.sessions),
            binding: svcInfo(binding),
            session: svcInfo(session),
            assistantStream: svcInfo(as),
            eventSource: svcInfo(es),
            sessionProtoHas: {
              acceptEventChange: !!(session && Object.getOwnPropertyNames(Object.getPrototypeOf(session)).includes('acceptEventChange')),
              publishAssistantEntry: !!(session && Object.getOwnPropertyNames(Object.getPrototypeOf(session)).includes('publishAssistantEntry'))
            },
            asType: as ? { acceptFrame: typeof as.acceptFrame, acceptDurable: typeof as.acceptDurable } : null
          };
        } catch (ePs) { diag.services = { error: String(ePs && ePs.message ? ePs.message : ePs) }; }
      }
      if (typeof d.css === 'string') {
        try {
          var cssEl = document.getElementById('dsh-mtp-debug-css');
          if (!cssEl) { cssEl = document.createElement('style'); cssEl.id = 'dsh-mtp-debug-css'; document.head.appendChild(cssEl); }
          cssEl.textContent = d.css.slice(0, 8000);
        } catch (eCss) { void eCss; }
      }
      if (d.reactReset === true) {
        try { diag.reactReset = deepClearPerformed(); } catch (eRr) { diag.reactReset = { error: String(eRr && eRr.message ? eRr.message : eRr) }; }
      }
      if (d.textStress && typeof d.textStress === 'object') {
        try {
          var ts = d.textStress;
          if (diag.stressTimer) { window.clearInterval(diag.stressTimer); diag.stressTimer = null; }
          if (ts.stop === true) {
            if (diag.stress) diag.stress.stoppedAt = Math.round(performance.now());
          } else {
            var tsSel = typeof ts.selector === 'string' && ts.selector ? ts.selector : 'span._0KdI3W_text';
            var tsInterval = Math.max(30, Number(ts.intervalMs) || 250);
            var tsTicks = Math.max(1, Math.min(80, Number(ts.ticks) || 12));
            var tsMode = ts.mode === 'append' ? 'append' : (ts.mode === 'data' ? 'data' : 'toggle');
            var tsPickLast = ts.pick === 'last';
            var tsInfo = diag.stress = {
              startedAt: Math.round(performance.now()), selector: tsSel, intervalMs: tsInterval, ticks: tsTicks, mode: tsMode,
              fired: 0, found: 0, missing: 0, chars: 0, tickTimes: []
            };
            var tsBase = '';
            diag.stressTimer = window.setInterval(function () {
              var el = null;
              if (tsPickLast) { var allEls = document.querySelectorAll(tsSel); el = allEls.length ? allEls[allEls.length - 1] : null; }
              else el = document.querySelector(tsSel);
              if (!el) { tsInfo.missing += 1; }
              else {
                if (tsInfo.found === 0) {
                  tsBase = el.textContent || '';
                  try {
                    var sf = el.closest('[data-chat-flow-kind]');
                    tsInfo.targetInfo = { cls: el.className || '', parentCls: el.parentElement ? el.parentElement.className || '' : '', flowKind: sf ? sf.getAttribute('data-chat-flow-kind') : '', flowKey: sf ? sf.getAttribute('data-chat-node-key') : '', inRunning: !!(el.closest && el.closest('[data-chat-running]')) };
                  } catch (eTi) { void eTi; }
                }
                tsInfo.found += 1;
                var nextText = tsMode === 'append' ? (tsInfo.text || tsBase) + 'x' : (el.textContent && el.textContent.endsWith('.') ? el.textContent.slice(0, -1) : (el.textContent || '') + '.');
                if (tsMode === 'append') tsInfo.text = nextText;
                if (tsMode === 'data' && el.firstChild && el.firstChild.nodeType === 3) {
                  el.firstChild.data = nextText;
                } else {
                  el.textContent = nextText;
                }
                tsInfo.chars += nextText.length;
              }
              tsInfo.fired += 1;
              tsInfo.tickTimes.push(Math.round(performance.now()));
              if (tsInfo.tickTimes.length > 40) tsInfo.tickTimes.shift();
              if (tsInfo.fired >= tsInfo.ticks) {
                window.clearInterval(diag.stressTimer);
                diag.stressTimer = null;
                tsInfo.endedAt = Math.round(performance.now());
                try {
                  var elR = document.querySelector(tsSel);
                  if (elR && (tsMode === 'toggle' || tsMode === 'data') && tsBase) {
                    if (tsMode === 'data' && elR.firstChild && elR.firstChild.nodeType === 3) elR.firstChild.data = tsBase;
                    else elR.textContent = tsBase;
                  }
                } catch (eRs) { void eRs; }
              }
            }, tsInterval);
          }
        } catch (eStress) { diag.stress = { error: String(eStress && eStress.message ? eStress.message : eStress) }; }
      }
      if (d.clearDraft === true) {
        try { shell.setDraft(''); } catch (e0) { void e0; }
      }
      if ('deferSet' in d) {
        var state = shell.state;
        if (!state.__dshMtpOrigSet) {
          state.__dshMtpOrigSet = state.set.bind(state);
          state.set = function (next) {
            if (!state.__dshMtpDeferMode || state.__dshMtpDeferMode === 'off') {
              return state.__dshMtpOrigSet(next);
            }
            state.__dshMtpPending = next;
            if (state.__dshMtpScheduled) return;
            state.__dshMtpScheduled = true;
            var mode = state.__dshMtpDeferMode;
            var flush = function () {
              state.__dshMtpScheduled = false;
              var v = state.__dshMtpPending;
              state.__dshMtpPending = undefined;
              if (v !== undefined) state.__dshMtpOrigSet(v);
            };
            if (mode === 'timeout') window.setTimeout(flush, 0);
            else if (mode === 'task16') window.setTimeout(flush, 16);
            else if (mode === 'raf') window.requestAnimationFrame(flush);
            else Promise.resolve().then(flush);
          };
        }
        if (d.deferSet === true) {
          state.__dshMtpDeferMode = d.mode || 'microtask';
          diag.deferState = { enabled: true, mode: state.__dshMtpDeferMode, sessionId: sessionId };
        } else {
          state.__dshMtpDeferMode = 'off';
          state.__dshMtpScheduled = false;
          diag.deferState = { enabled: false, sessionId: sessionId };
        }
      }
      if ('deferPersist' in d) {
        if (typeof shell.persistDraft === 'function' && !shell.__dshMtpPersistOrig) {
          shell.__dshMtpPersistOrig = shell.persistDraft;
          shell.persistDraft = function () {
            var args = arguments;
            if (!shell.__dshMtpDeferPersist) return shell.__dshMtpPersistOrig.apply(this, args);
            shell.__dshMtpLatestPersistArgs = args;
            if (shell.__dshMtpPersistTimer) window.clearTimeout(shell.__dshMtpPersistTimer);
            shell.__dshMtpPersistTimer = window.setTimeout(function () {
              shell.__dshMtpPersistTimer = null;
              var pendingArgs = shell.__dshMtpLatestPersistArgs;
              shell.__dshMtpLatestPersistArgs = null;
              if (pendingArgs) shell.__dshMtpPersistOrig.apply(shell, pendingArgs);
            }, typeof d.persistDelayMs === 'number' && d.persistDelayMs >= 0 ? d.persistDelayMs : 120);
          };
        }
        shell.__dshMtpDeferPersist = d.deferPersist === true;
        if (!shell.__dshMtpDeferPersist && shell.__dshMtpPersistTimer) {
          window.clearTimeout(shell.__dshMtpPersistTimer);
          shell.__dshMtpPersistTimer = null;
          if (shell.__dshMtpLatestPersistArgs) {
            shell.__dshMtpPersistOrig.apply(shell, shell.__dshMtpLatestPersistArgs);
            shell.__dshMtpLatestPersistArgs = null;
          }
        }
        diag.deferPersist = {
          enabled: shell.__dshMtpDeferPersist,
          delayMs: typeof d.persistDelayMs === 'number' ? d.persistDelayMs : 120
        };
      }
      if (d.instrumentShell === true && !shell.__dshMtpInstrumented) {
        shell.__dshMtpInstrumented = true;
        try {
          var origRefresh = shell.draftEditor.refreshProjection;
          shell.draftEditor.refreshProjection = function () {
            var t0 = performance.now();
            try { return origRefresh.apply(this, arguments); }
            finally { recordPart('refreshProjection', t0); }
          };
          var origPublish = shell.publish;
          shell.publish = function () {
            var t0 = performance.now();
            try { return origPublish.apply(this, arguments); }
            finally { recordPart('publish', t0); }
          };
          if (typeof shell.persistDraft === 'function') {
            var origPersist = shell.persistDraft;
            shell.persistDraft = function () {
              var t0 = performance.now();
              try { return origPersist.apply(this, arguments); }
              finally { recordPart('persistDraft', t0); }
            };
          }
          var ctrl = typeof shell.deps.inputTriggers === 'function' ? shell.deps.inputTriggers() : null;
          if (ctrl && typeof ctrl.track === 'function') {
            var origTrack = ctrl.track;
            ctrl.track = function () {
              var t0 = performance.now();
              try { return origTrack.apply(this, arguments); }
              finally { recordPart('inputTriggers.track', t0); }
            };
          }
          var origCompose = shell.compose;
          shell.compose = function () {
            var t0 = performance.now();
            try { return origCompose.apply(this, arguments); }
            finally { recordPart('compose', t0); }
          };
          diag.instrumentedShell = { sessionId: sessionId, hasCtrl: !!ctrl, hasPersist: typeof origPersist === 'function' };
        } catch (eI) { diag.debugError = 'instrument: ' + String(eI && eI.message ? eI.message : eI); }
      }
      if (d.instrumentEditor === true) {
        try {
          var editor = shell.draftEditor && shell.draftEditor.editor;
          if (editor && !editor.__dshMtpInstrumented) {
            editor.__dshMtpInstrumented = true;
            var wrapEditorFn = function (owner, name, label) {
              if (!owner || typeof owner[name] !== 'function') return;
              var orig = owner[name];
              owner[name] = function () {
                var t0 = performance.now();
                try { return orig.apply(this, arguments); }
                finally { recordPart(label, t0); }
              };
            };
            wrapEditorFn(editor, 'update', 'editor.update');
            wrapEditorFn(editor, 'dispatchCommand', 'editor.dispatchCommand');
            var maps = editor._listeners || {};
            ['update', 'decorator', 'mutation', 'textcontent', 'root', 'editable'].forEach(function (kind) {
              var m = maps[kind];
              if (!m || typeof m.forEach !== 'function' || typeof m.set !== 'function') return;
              var entries = [];
              m.forEach(function (value, key) { entries.push([key, value]); });
              for (var i = 0; i < entries.length; i += 1) {
                var key = entries[i][0];
                var value = entries[i][1];
                if (typeof key !== 'function') continue;
                var label = 'listener.' + kind + '#' + i;
                diag.listenerLabels[label] = clipText(String(key), 220);
                (function (originalFn, partLabel) {
                  var wrapped = function () {
                    var t0 = performance.now();
                    try { return originalFn.apply(this, arguments); }
                    finally { recordPart(partLabel, t0); }
                  };
                  m.delete(originalFn);
                  m.set(wrapped, value);
                })(key, label);
              }
            });
            diag.editorInstrumented = {
              methodKeys: Object.keys(editor).filter(function (k) { return k.indexOf('listener') >= 0 || k.indexOf('_') === 0; }).slice(0, 40),
              listenerKinds: Object.keys(maps)
            };
          }
        } catch (eE) { diag.debugError = 'editor: ' + String(eE && eE.message ? eE.message : eE); }
      }
    }

    function installStyle() {
      if (feat.styleEl) return;
      try {
        var el = document.getElementById(STYLE_ID);
        if (!el) {
          el = document.createElement('style');
          el.id = STYLE_ID;
          el.textContent =
            '.' + CV_CLASS + ' > *:not([hidden]){content-visibility:auto;contain-intrinsic-size:auto var(' + CV_VAR + ',220px);}' +
            '.' + CV_CLASS + ' > :nth-last-child(-n+4){content-visibility:visible;}' +
            '.' + CV_CLASS + ' > [aria-busy="true"]{content-visibility:visible;}';
          document.head.appendChild(el);
        }
        feat.styleEl = el;
      } catch (e) { void e; }
    }

    function installRafGate() {
      if (feat.rafPatched) return;
      try {
        feat.nativeRaf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
        feat.nativeCancel = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : null;
        if (!feat.nativeRaf) return;
        window.requestAnimationFrame = function (cb) {
          if (typeof cb !== 'function') return feat.nativeRaf(cb);
          var target = cb;
          if (deep.enabled) {
            deep.rafSeq += 1;
            var label = (cb.name || clipText(String(cb), 140)).replace(/\s+/g, ' ');
            var site = deep.rafSeq % 4 === 0 ? deepStack() : '';
            target = function (ts) {
              if (!deep.enabled) return cb(ts);
              var t0 = performance.now();
              try { return cb(ts); }
              finally { deepNoteRaf(label, site, performance.now() - t0); }
            };
          }
          if (!feat.cfg.pauseHiddenRaf || !document.hidden) return feat.nativeRaf(target);
          var id = RAF_BASE + feat.rafSeq++;
          feat.rafQueue.set(id, target);
          return id;
        };
        window.cancelAnimationFrame = function (id) {
          if (typeof id === 'number' && id >= RAF_BASE && feat.rafQueue.has(id)) {
            feat.rafQueue.delete(id);
            return;
          }
          if (feat.nativeCancel) feat.nativeCancel(id);
        };
        feat.onVisibility = function () {
          if (document.hidden || feat.rafQueue.size === 0) return;
          var pending = [];
          feat.rafQueue.forEach(function (cb) { pending.push(cb); });
          feat.rafQueue.clear();
          feat.nativeRaf(function (ts) {
            for (var i = 0; i < pending.length; i += 1) {
              try { pending[i](ts); } catch (e) { void e; }
            }
          });
        };
        document.addEventListener('visibilitychange', feat.onVisibility);
        feat.rafPatched = true;
      } catch (e) { void e; }
    }

    function pickListIn(root) {
      if (!root) return null;
      var best = null;
      var bestKids = 0;
      var cur = root;
      for (var depth = 0; depth < 16 && cur; depth += 1) {
        var kids = cur.children ? cur.children.length : 0;
        if (kids > bestKids) { best = cur; bestKids = kids; }
        // The actual message list may sit behind several single-child wrappers
        // (scrollBody > wrapper > viewArea > frame > root > scroll > column > list).
        if (kids >= 24) return cur;
        var next = null;
        var nextDesc = -1;
        if (cur.children) {
          for (var i = 0; i < cur.children.length; i += 1) {
            var ch = cur.children[i];
            var desc = ch && typeof ch.getElementsByTagName === 'function'
              ? ch.getElementsByTagName('*').length
              : 0;
            if (desc > nextDesc) { nextDesc = desc; next = ch; }
          }
        }
        if (!next || nextDesc <= 0) break;
        cur = next;
      }
      return bestKids >= 24 ? best : null;
    }

    function collectTargets() {
      var out = [];
      var selectors = ['[data-slot="conversation.session"]', '[data-slot="conversation.messages"]', '[class*="scrollBody"]', '[class*="viewArea"]'];
      var roots = [];
      for (var i = 0; i < selectors.length; i += 1) {
        var found;
        try { found = document.querySelectorAll(selectors[i]); } catch (e) { found = []; }
        for (var j = 0; j < found.length; j += 1) {
          if (roots.indexOf(found[j]) < 0) roots.push(found[j]);
        }
      }
      if (roots.length === 0) {
        try {
          var loose = document.querySelectorAll('[class*="scroll"]');
          for (var k = 0; k < loose.length && roots.length < 4; k += 1) {
            if (loose[k].children && loose[k].children.length > 0) roots.push(loose[k]);
          }
        } catch (e) { void e; }
      }
      for (var r = 0; r < roots.length; r += 1) {
        var list = pickListIn(roots[r]);
        if (list && out.indexOf(list) < 0) out.push(list);
      }
      return out;
    }

    function avgChildHeight(el) {
      var n = Math.min(el.children.length, 20);
      var sum = 0;
      var cnt = 0;
      for (var i = 0; i < n; i += 1) {
        var hgt = 0;
        try { hgt = el.children[i].getBoundingClientRect().height; } catch (e) { hgt = 0; }
        if (hgt > 0) { sum += hgt; cnt += 1; }
      }
      if (!cnt) return 220;
      return Math.max(48, Math.round(sum / cnt));
    }

    function markList(el) {
      if (!el || el.children.length < 24) return;
      try {
        // Measure once when the list is first tagged. Re-measuring every scan forces
        // layout on the whole conversation and itself shows up as a periodic hitch.
        // `contain-intrinsic-size: auto` remembers real rendered sizes afterwards.
        var fresh = !el.classList.contains(CV_CLASS);
        if (fresh || !el.style.getPropertyValue(CV_VAR)) {
          var hgt = avgChildHeight(el);
          el.style.setProperty(CV_VAR, hgt + 'px');
        }
        if (fresh) el.classList.add(CV_CLASS);
      } catch (e) { void e; }
    }

    function unmarkList(el) {
      try {
        el.classList.remove(CV_CLASS);
        el.style.removeProperty(CV_VAR);
      } catch (e) { void e; }
    }

    function clearLists() {
      for (var i = 0; i < feat.tagged.length; i += 1) unmarkList(feat.tagged[i]);
      feat.tagged = [];
    }

    function applyLazyList() {
      if (!feat.cfg.lazyList) { clearLists(); return; }
      var targets;
      try { targets = collectTargets(); } catch (e) { targets = []; }
      for (var i = feat.tagged.length - 1; i >= 0; i -= 1) {
        if (targets.indexOf(feat.tagged[i]) < 0 || !document.contains(feat.tagged[i])) {
          unmarkList(feat.tagged[i]);
          feat.tagged.splice(i, 1);
        }
      }
      for (var t = 0; t < targets.length; t += 1) {
        if (feat.tagged.indexOf(targets[t]) < 0) feat.tagged.push(targets[t]);
        markList(targets[t]);
      }
    }

    function lazySummary() {
      var lists = 0;
      var items = 0;
      for (var i = 0; i < feat.tagged.length; i += 1) {
        if (!feat.tagged[i] || !document.contains(feat.tagged[i])) continue;
        lists += 1;
        items += Math.max(0, feat.tagged[i].children.length - 4);
      }
      return { lists: lists, items: items };
    }

    function isStreaming() {
      try { return !!document.querySelector('[aria-busy="true"],[data-streaming="true"]'); } catch (e) { return false; }
    }

    function scanTick() {
      feat.scanTimer = null;
      if (!feat.cfg.lazyList) return;
      if (document.hidden) { scheduleScan(); return; }
      if (isStreaming()) { scheduleScan(1800); return; }
      // Once the persistent list container is tagged, new children inherit the CSS
      // automatically. Re-scan rarely; a replaced/unmounted container fails isConnected.
      if (feat.tagged.length > 0) {
        var stillThere = true;
        for (var ti = 0; ti < feat.tagged.length; ti += 1) {
          if (!feat.tagged[ti] || !feat.tagged[ti].isConnected) { stillThere = false; break; }
        }
        if (stillThere) { scheduleScan(9000); return; }
      }
      var run = function () { try { applyLazyList(); } catch (e) { void e; } };
      try {
        if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 1200 });
        else setTimeout(run, 0);
      } catch (e) { void e; }
      scheduleScan();
    }

    function scheduleScan(delay) {
      if (feat.scanTimer) {
        if (!delay) return;
        clearTimeout(feat.scanTimer);
        feat.scanTimer = null;
      }
      feat.scanTimer = setTimeout(scanTick, delay || 3500);
    }

    function disposeFeatures() {
      if (window.__dshMtpWin11Gen !== GEN) return;
      removeDynamicWarmup();
      stopAdaptive();
      stopDiagnostics();
      if (feat.scanTimer) { clearTimeout(feat.scanTimer); feat.scanTimer = null; }
      clearLists();
      if (feat.rafPatched) {
        try { window.requestAnimationFrame = feat.nativeRaf; } catch (e) { void e; }
        try { window.cancelAnimationFrame = feat.nativeCancel; } catch (e) { void e; }
        if (feat.onVisibility) document.removeEventListener('visibilitychange', feat.onVisibility);
        feat.rafQueue.clear();
        feat.rafPatched = false;
      }
      if (feat.styleEl) { try { feat.styleEl.remove(); } catch (e) { void e; } feat.styleEl = null; }
      if (window[GLOBAL_DISPOSE_KEY] === disposeFeatures) {
        try { window[GLOBAL_DISPOSE_KEY] = null; } catch (e2) { void e2; }
      }
    }

    function applyFeatures() {
      feat.applied = true;
      installStyle();
      installRafGate();
      // 1.0.2: the experimental long-list content-visibility path is permanently off.
      clearLists();
      applyAdaptiveFeature();
      installDynamicWarmup();
    }

    function stopAdaptive() {
      if (!feat.adaptive) return;
      var runtime = feat.adaptive;
      feat.adaptive = null;
      try {
        runtime.dispose('disable');
        feat.adaptiveLastStats = runtime.snapshot();
      } catch (e) {
        feat.adaptiveError = String(e && e.message ? e.message : e);
      }
    }

    function installDynamicWarmup() {
      if (feat.dynamicWarmup) return;
      var doc = getDocument();
      var win = getWindow();
      if (!doc || !win) return;
      var state = { listeners: [], lastActivityAt: 0, lastWarmId: '', lastWarmAt: 0 };
      function postUiActivity() {
        var now = Date.now();
        if (now - state.lastActivityAt < 400) return;
        state.lastActivityAt = now;
        try {
          fetch('/api/dsh-mt-perf/ui-activity', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ until: now + 700 }),
            keepalive: true
          }).catch(function () {});
        } catch (e) { void e; }
      }
      function warmSessionId(id) {
        if (!id) return;
        var now = Date.now();
        if (state.lastWarmId === id && now - state.lastWarmAt < 400) return;
        state.lastWarmId = id;
        state.lastWarmAt = now;
        try {
          fetch('/api/dsh-mt-perf/warm-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: id }),
            keepalive: true
          }).catch(function () {});
        } catch (e) { void e; }
      }
      function rowSessionId(target) {
        var row = target && target.closest ? target.closest('[data-row-key^="session:"]') : null;
        if (!row) return '';
        var key = row.getAttribute('data-row-key') || '';
        return key.slice('session:'.length);
      }
      function onPointerDown(ev) {
        postUiActivity();
        var id = rowSessionId(ev.target);
        if (id) warmSessionId(id);
      }
      function onClick(ev) {
        postUiActivity();
        var id = rowSessionId(ev.target);
        if (id) warmSessionId(id);
      }
      function onActivity() { postUiActivity(); }
      function add(target, type, fn) {
        if (!target || typeof target.addEventListener !== 'function') return;
        var options = { capture: true, passive: true };
        target.addEventListener(type, fn, options);
        state.listeners.push({ target: target, type: type, fn: fn, options: options });
      }
      add(doc, 'pointerdown', onPointerDown);
      add(doc, 'click', onClick);
      add(win, 'keydown', onActivity);
      add(win, 'wheel', onActivity);
      add(win, 'touchstart', onActivity);
      feat.dynamicWarmup = state;
    }

    function removeDynamicWarmup() {
      var state = feat.dynamicWarmup;
      if (!state) return;
      for (var i = 0; i < state.listeners.length; i += 1) {
        var l = state.listeners[i];
        try { l.target.removeEventListener(l.type, l.fn, l.options); } catch (e) { void e; }
      }
      state.listeners = [];
      feat.dynamicWarmup = null;
    }

    function applyAdaptiveFeature() {
      if (!feat.applied) return;
      if (!feat.cfg.interactiveScheduler) {
        stopAdaptive();
        return;
      }
      if (feat.adaptive) return;
      if (!feat.remote || !feat.remote.streams) {
        feat.adaptiveError = 'remote.streams not ready';
        return;
      }
      try {
        var runtime = adaptiveCreateScheduler({
          mux: feat.remote.streams,
          generation: feat.connection && feat.connection.generation ? feat.connection.generation : null
        });
        runtime.install();
        feat.adaptive = runtime;
        feat.adaptiveLastStats = null;
        feat.adaptiveError = null;
      } catch (e) {
        feat.adaptiveError = String(e && e.message ? e.message : e);
        feat.adaptiveLastStats = { installError: feat.adaptiveError };
      }
    }

    // ------------------------------------------------------------------
    // Settings panel
    // ------------------------------------------------------------------
    function fmtMs(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '—';
      return n >= 100 ? (Math.round(n * 10) / 10) + ' ms' : (Math.round(n * 1000) / 1000) + ' ms';
    }
    function fmtMb(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '0';
      return (n / 1048576).toFixed(1);
    }
    function phaseText(t, phase) {
      var key = 'phase_' + phase;
      var s = t(key);
      return s === key ? phase : s;
    }

    function makePanel(getT) {
      return function Panel() {
        var t = getT();
        var stateArr = React.useState(null); var data = stateArr[0]; var setData = stateArr[1];
        var errArr = React.useState(''); var err = errArr[0]; var setErr = errArr[1];
        var busyArr = React.useState(false); var busy = busyArr[0]; var setBusy = busyArr[1];
        var cfgArr = React.useState(function () { return Object.assign({}, feat.cfg); }); var clientCfg = cfgArr[0]; var setClientCfg = cfgArr[1];
        var tickArr = React.useState(0); var tick = tickArr[0]; var setTick = tickArr[1];
        var busyRef = React.useRef(false);
        var coreBusyArr = React.useState(false); var coreBusy = coreBusyArr[0]; var setCoreBusy = coreBusyArr[1];
        var coreMsgArr = React.useState(''); var coreMsg = coreMsgArr[0]; var setCoreMsg = coreMsgArr[1];
        var coreErrArr = React.useState(''); var coreErr = coreErrArr[0]; var setCoreErr = coreErrArr[1];

        React.useEffect(function () {
          var alive = true;
          function refresh() {
            if (busyRef.current) return;
            fetch('/api/dsh-mt-perf/status', { cache: 'no-store' })
              .then(function (r) { return r.json(); })
              .then(function (j) {
                if (!alive) return;
                if (j && j.ok !== false) { setData(j); setErr(''); }
                else setErr(t('hostUnavailable'));
              })
              .catch(function (e) { if (alive) setErr(String(e && e.message ? e.message : e)); });
          }
          refresh();
          var timer = window.setInterval(refresh, 2000);
          return function () { alive = false; window.clearInterval(timer); };
        }, []);

        function postConfig(patch) {
          busyRef.current = true;
          setBusy(true);
          fetch('/api/dsh-mt-perf/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch)
          }).then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok && j.value) { setData(j.value); setErr(''); }
            else setErr((j && j.error) || 'config failed');
          }).catch(function (e) { setErr(String(e && e.message ? e.message : e)); })
            .then(function () { busyRef.current = false; setBusy(false); });
        }

        function injectCore() {
          if (busyRef.current) return;
          busyRef.current = true;
          setCoreBusy(true);
          setCoreErr('');
          setCoreMsg('');
          fetch('/api/dsh-mt-perf/core-patch/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (s) {
            if (!s || !s.ok || !s.intentToken) throw new Error('core intent token unavailable');
            return fetch('/api/dsh-mt-perf/core-patch/apply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-dsh-mt-perf-core-intent': s.intentToken },
              body: '{}'
            });
          }).then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok) {
              var cp = j.corePatch || j.status || null;
              if (cp) {
                setData(function (prev) { if (!prev) return prev; var next = Object.assign({}, prev); next.corePatch = cp; return next; });
              }
              setCoreMsg(j.alreadyInjected ? t('coreAlready') : t('coreInjectSuccess'));
              setCoreErr('');
            } else {
              if (j && j.corePatch) {
                var cpErr = j.corePatch;
                setData(function (prev) { if (!prev) return prev; var next = Object.assign({}, prev); next.corePatch = cpErr; return next; });
              }
              setCoreErr(j && j.code === 'UNSUPPORTED_VERSION' ? t('coreUnsupported') : interpolate(t('coreInjectFailed'), { error: (j && j.error) || 'unknown error' }));
            }
          }).catch(function (e) {
            setCoreErr(interpolate(t('coreInjectFailed'), { error: String(e && e.message ? e.message : e) }));
          }).then(function () { busyRef.current = false; setCoreBusy(false); });
        }

        function flipHost(key) {
          if (!data || !data.settings) return;
          var patch = {}; patch[key] = !data.settings[key]; postConfig(patch);
        }
        function flipClient(key) {
          var next = Object.assign({}, clientCfg);
          next[key] = !next[key];
          setClientCfg(next);
          feat.cfg = next;
          saveClientCfg(next);
          applyFeatures();
          setTick(tick + 1);
        }

        var card = {
          padding: '14px 16px', borderRadius: '12px', marginBottom: '12px',
          border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.25))',
          background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.06))'
        };
        var row = { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '3px 0', fontSize: '13px', lineHeight: '1.6' };
        var k = { color: 'var(--dsw-alias-label-secondary, #aaa)' };
        var v = { color: 'var(--dsw-alias-label-primary, #eee)', fontWeight: 500, textAlign: 'right', wordBreak: 'break-word' };
        var h2 = { fontSize: '17px', fontWeight: 600, margin: '0 0 4px' };
        var h3 = { fontSize: '14px', fontWeight: 600, margin: '0 0 8px' };
        var sub = { color: 'var(--dsw-alias-label-secondary, #aaa)', fontSize: '12.5px', marginBottom: '14px' };
        var toggleLabel = { display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', lineHeight: '1.6', margin: '6px 0', cursor: 'pointer' };
        var btn = { padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35))', background: 'var(--dsw-alias-bg-layer-2, rgba(128,128,128,.12))', color: 'var(--dsw-alias-label-primary, #eee)', fontSize: '12.5px', cursor: 'pointer' };

        if (!data) {
          return h('div', { style: { padding: '4px 2px' } },
            h('div', { style: h2 }, t('title')),
            h('div', { style: sub }, t('subtitle')),
            h('div', { style: { fontSize: '13px', opacity: 0.8 } }, t('loading')),
            err ? h('div', { style: { color: '#f87171', marginTop: '8px', fontSize: '12.5px' } }, err) : null);
        }

        var topo = data.topology || {};
        var fr = data.fastRead || {};
        var wp = data.workerPool || {};
        var wu = data.warmup || {};
        var st = data.settings || {};
        var summary = lazySummary();
        var adaptiveView = feat.adaptive ? feat.adaptive.snapshot() : feat.adaptiveLastStats;
        var cp = data.corePatch || null;
        var coreStateKey = 'coreState_' + ((cp && cp.state) || 'unavailable');
        var coreStateText = t(coreStateKey);
        if (coreStateText === coreStateKey) coreStateText = String((cp && cp.state) || 'unavailable');
        var coreStateColor = cp && cp.state === 'injected' ? '#34d399' : (cp && (cp.state === 'unknown' || cp.state === 'unavailable')) ? '#f59e0b' : null;
        var coreCanClick = !!(cp && cp.supported && cp.canApply) && !coreBusy && !busy;

        return h('div', { style: { padding: '4px 2px', maxWidth: '820px' } },
          h('div', { style: h2 }, t('title')),
          h('div', { style: sub }, t('subtitle')),

          h('div', { style: card },
            h('div', { style: h3 }, t('topology')),
            h('div', { style: row }, h('span', { style: k }, 'P / E'), h('span', { style: v }, topo.eCores > 0 ? interpolate(t('cores'), { p: topo.pCores, e: topo.eCores, logical: topo.logicalCores }) : interpolate(t('nonHybrid'), { p: topo.pCores, logical: topo.logicalCores }))),
            h('div', { style: row }, h('span', { style: k }, 'CPU'), h('span', { style: v }, String(topo.model || 'unknown'))),
            h('div', { style: row }, h('span', { style: k }, t('source')), h('span', { style: v }, String(topo.source || '—') + (data.topologyRefined ? ' ✓' : ''))),
            data.topologyError ? h('div', { style: { color: '#f59e0b', fontSize: '12px', marginTop: '4px' } }, data.topologyError) : null),

          h('div', { style: card },
            h('div', { style: h3 }, t('fastRead')),
            h('div', { style: row }, h('span', { style: k }, t('calls')), h('span', { style: v }, String(fr.calls || 0))),
            h('div', { style: row }, h('span', { style: k }, t('fastCalls') + ' / ' + t('fallbackCalls')), h('span', { style: v }, String(fr.fastCalls || 0) + ' / ' + String(fr.fallbackCalls || 0))),
            h('div', { style: row }, h('span', { style: k }, t('avgFast') + ' / ' + t('maxFast')), h('span', { style: v }, fmtMs(fr.avgFastMs) + ' / ' + fmtMs(fr.maxFastMs))),
            h('div', { style: row }, h('span', { style: k }, t('eventsSkipped')), h('span', { style: v }, String((fr.eventsSkipped || 0).toLocaleString()) + '  (' + String((fr.eventsCopied || 0).toLocaleString()) + ' cloned)')),
            h('div', { style: { fontSize: '12px', opacity: 0.72, marginTop: '6px' } }, t('savedNote'))),

          h('div', { style: card },
            h('div', { style: h3 }, t('workers')),
            h('div', { style: row }, h('span', { style: k }, t('workerPool')), h('span', { style: v }, String(wp.liveWorkers || 0) + ' / ' + String(wp.maxWorkers || 0))),
            h('div', { style: row }, h('span', { style: k }, t('workerDone')), h('span', { style: v }, String(wp.completed || 0) + ' / ' + String(wp.failed || 0) + ' / ' + String(wp.timedOut || 0))),
            h('div', { style: row }, h('span', { style: k }, t('workerQueue')), h('span', { style: v }, String(wp.queued || 0) + ' / ' + String(wp.maxMs || 0) + ' ms')),
            h('div', { style: row }, h('span', { style: k }, t('warmup')), h('span', { style: v }, phaseText(t, wu.phase || 'idle'))),
            h('div', { style: row }, h('span', { style: k }, 'files'), h('span', { style: v }, interpolate(t('warmupProgress'), { done: wu.filesDone || 0, total: wu.filesSelected || 0, mb: fmtMb(wu.warmedBytes || 0) }))),
            h('div', { style: row }, h('span', { style: k }, t('warmupDynamic')), h('span', { style: v }, wu.dynamic && wu.dynamic.sessionId ? interpolate(t('warmupDynamicProgress'), { session: String(wu.dynamic.sessionId).slice(0, 8), phase: String(wu.dynamic.phase || 'idle'), mb: fmtMb(wu.dynamic.bytes || 0) }) : '—')),
            h('div', { style: row }, h('span', { style: k }, t('warmupLast')), h('span', { style: v }, fmtMs(wu.lastMs || 0) + (wu.error ? ' · ' + wu.error : '')))),

          h('div', { style: card },
            h('div', { style: h3 }, t('hostOptions')),
            h('label', { style: toggleLabel }, h('input', { type: 'checkbox', checked: !!st.fastReadEvent, disabled: busy, onChange: function () { flipHost('fastReadEvent'); } }), h('span', null, t('fastReadToggle'))),
            h('label', { style: toggleLabel }, h('input', { type: 'checkbox', checked: !!st.workers, disabled: busy, onChange: function () { flipHost('workers'); } }), h('span', null, t('workersToggle'))),
            h('label', { style: toggleLabel }, h('input', { type: 'checkbox', checked: !!st.warmupEnabled, disabled: busy, onChange: function () { flipHost('warmupEnabled'); } }), h('span', null, t('warmupToggle'))),
            h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
              h('button', { style: btn, disabled: busy, onClick: function () { postConfig({ warmupNow: true }); } }, t('warmupNow')),
              h('button', { style: btn, disabled: busy, onClick: function () { setTick(tick + 1); fetch('/api/dsh-mt-perf/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok !== false) { setData(j); setErr(''); } else setErr(t('hostUnavailable')); }).catch(function () {}); } }, t('refresh')))),

          h('div', { style: card },
            h('div', { style: h3 }, t('coreOptions')),
            h('div', { style: { fontSize: '12.5px', lineHeight: '1.7', opacity: 0.86, marginBottom: '8px' } }, t('coreDesc')),
            h('div', { style: row }, h('span', { style: k }, t('coreStateLabel')), h('span', { style: Object.assign({}, v, coreStateColor ? { color: coreStateColor } : null) }, coreStateText)),
            cp && cp.error ? h('div', { style: { color: '#f59e0b', fontSize: '12px', marginTop: '4px' } }, String(cp.error)) : null,
            cp && cp.asarBytes ? h('div', { style: { fontSize: '12px', opacity: 0.72, marginTop: '4px' } }, interpolate(t('coreSize'), { size: fmtMb(cp.asarBytes) })) : null,
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap' } },
              h('button', { style: Object.assign({}, btn, coreCanClick ? { background: 'var(--dsw-alias-brand-primary, #4f8cff)', borderColor: 'transparent', color: '#fff', fontWeight: 600 } : null), disabled: !coreCanClick, onClick: injectCore }, coreBusy ? t('coreInjecting') : t('coreInject'))),
            coreMsg ? h('div', { style: { color: '#34d399', fontSize: '12.5px', marginTop: '8px', lineHeight: '1.6' } }, coreMsg) : null,
            coreErr ? h('div', { style: { color: '#f87171', fontSize: '12.5px', marginTop: '8px', lineHeight: '1.6' } }, coreErr) : null,
            cp && cp.record && cp.record.backupPath ? h('div', { style: { fontSize: '11.5px', opacity: 0.62, marginTop: '6px', wordBreak: 'break-all' } }, interpolate(t('coreBackup'), { path: cp.record.backupPath })) : null,
            cp && cp.ok && !cp.supported && !coreErr ? h('div', { style: { color: '#f59e0b', fontSize: '12px', marginTop: '6px', lineHeight: '1.6' } }, t('coreUnsupported')) : null),

          h('div', { style: card },
            h('div', { style: h3 }, t('clientOptions')),
            h('label', { style: toggleLabel }, h('input', { type: 'checkbox', checked: !!clientCfg.interactiveScheduler, onChange: function () { flipClient('interactiveScheduler'); } }), h('span', null, t('adaptiveToggle'))),
            h('label', { style: toggleLabel }, h('input', { type: 'checkbox', checked: !!clientCfg.pauseHiddenRaf, onChange: function () { flipClient('pauseHiddenRaf'); } }), h('span', null, t('pauseRafToggle'))),
            adaptiveView ? h('div', { style: { fontSize: '12px', opacity: 0.78, marginTop: '4px' } },
              adaptiveView.installError
                ? interpolate(t('adaptiveError'), { error: adaptiveView.installError })
                : interpolate(t('adaptiveActive'), {
                  stress: Math.round((adaptiveView.stress || 0) * 100),
                  mode: adaptiveView.mode || '—',
                  queued: adaptiveView.queuedFrames || adaptiveView.queued || 0,
                  batches: adaptiveView.batches || 0,
                  delay: Math.round(adaptiveView.maxObservedDelayMs || 0)
                })) : null),

          err ? h('div', { style: { color: '#f87171', fontSize: '12.5px', margin: '6px 0' } }, t('error') + ': ' + err) : null,
          h('div', { style: { fontSize: '12px', opacity: 0.65, lineHeight: '1.7' } }, t('note')));
      };
    }

    function apply(ctx) {
      // HMR may run a new factory before the previous context is disposed. Unwind the
      // prior instance through a window-level handshake and ignore late stale disposers.
      try {
        if (typeof window[GLOBAL_DISPOSE_KEY] === 'function') window[GLOBAL_DISPOSE_KEY]();
      } catch (e0) { void e0; }
      GEN = (Number(window.__dshMtpWin11Gen) || 0) + 1;
      window.__dshMtpWin11Gen = GEN;
      try { window[GLOBAL_DISPOSE_KEY] = disposeFeatures; } catch (e1) { void e1; }
      try {
        ctx.inject(['conversation', 'sessions'], function (scope) {
          var conv = typeof scope.get === 'function' ? scope.get('conversation') : scope.conversation;
          var sess = typeof scope.get === 'function' ? scope.get('sessions') : scope.sessions;
          diag.shellAccess = {
            conversation: !!conv,
            conversationKeys: conv ? Object.keys(conv).slice(0, 40) : [],
            hasInput: !!(conv && conv.input),
            inputKeys: conv && conv.input ? Object.keys(conv.input).slice(0, 40) : [],
            inputMethods: conv && conv.input ? Object.getOwnPropertyNames(Object.getPrototypeOf(conv.input)).slice(0, 60) : [],
            sessions: !!sess
          };
          diag.conv = conv;
          diag.sessions = sess;
          if (!conv || !conv.input) return;
          diag.probeShellFn = function (sessionId) {
            var shell = null;
            var how = '';
            try {
              if (typeof conv.input.shell === 'function') { shell = conv.input.shell(sessionId); how = 'input.shell'; }
            } catch (eShell) {
              return { error: 'input.shell: ' + String(eShell && eShell.message ? eShell.message : eShell) };
            }
            if (!shell && typeof conv.input.for === 'function' && sess && typeof sess.binding === 'function') {
              var binding = sess.binding(sessionId);
              if (binding) { shell = conv.input.for(binding.ctx); how = 'input.for(binding.ctx)'; }
            }
            if (!shell) return { error: 'no shell', how: how, inputKeys: Object.keys(conv.input) };
            var proto = Object.getPrototypeOf(shell);
            var draftEditor = shell.draftEditor;
            var dproto = draftEditor ? Object.getPrototypeOf(draftEditor) : null;
            var snapshot = shell.snapshot;
            return {
              how: how,
              shellKeys: Object.keys(shell).slice(0, 60),
              shellProtoMethods: proto ? Object.getOwnPropertyNames(proto).slice(0, 80) : [],
              draftKeys: draftEditor ? Object.keys(draftEditor).slice(0, 60) : [],
              draftProtoMethods: dproto ? Object.getOwnPropertyNames(dproto).slice(0, 80) : [],
              snapshot: snapshot ? {
                draft: snapshot.draft,
                draftRev: snapshot.draftRev,
                phase: snapshot.phase,
                occurrences: snapshot.occurrences ? snapshot.occurrences.length : 0,
                attachmentIds: snapshot.attachmentIds ? snapshot.attachmentIds.length : 0,
                queue: snapshot.queue ? snapshot.queue.length : 0
              } : null,
              stateKeys: shell.state ? Object.keys(shell.state).slice(0, 30) : [],
              stateProto: shell.state ? Object.getOwnPropertyNames(Object.getPrototypeOf(shell.state)).slice(0, 40) : []
            };
          };
        });
      } catch (eSvc) {
        diag.shellAccess = { error: String(eSvc && eSvc.message ? eSvc.message : eSvc) };
      }
      try {
        ctx.inject(['uiWorkspace'], function (scope) {
          diag.uiWorkspace = typeof scope.get === 'function' ? scope.get('uiWorkspace') : scope.uiWorkspace;
        });
      } catch (eUi) {
        diag.uiWorkspace = null;
        diag.uiWorkspaceError = String(eUi && eUi.message ? eUi.message : eUi);
      }
      try {
        if (!diag.uiWorkspace && typeof ctx.get === 'function') {
          diag.uiWorkspace = ctx.get('uiWorkspace');
        }
      } catch (eUiGet) { diag.uiWorkspaceError = String(eUiGet && eUiGet.message ? eUiGet.message : eUiGet); }
      try {
        ctx.inject(['remote', 'connection'], function (scope) {
          feat.remote = typeof scope.get === 'function' ? scope.get('remote') : scope.remote;
          feat.connection = typeof scope.get === 'function' ? scope.get('connection') : scope.connection;
          try { applyAdaptiveFeature(); } catch (eAdaptive) {
            feat.adaptiveError = String(eAdaptive && eAdaptive.message ? eAdaptive.message : eAdaptive);
          }
        });
      } catch (eNet) { feat.adaptiveError = String(eNet && eNet.message ? eNet.message : eNet); }
      var locale = ctx && ctx.locale ? ctx.locale : null;
      var t = function (key) { return (zh[key] !== undefined ? zh[key] : key); };
      if (locale && typeof locale.register === 'function') {
        try { ctx.effect(function () { return locale.register(NS, { zh: zh, en: en }); }, NS + ': dictionaries'); } catch (e) { void e; }
        try { if (typeof locale.bind === 'function') t = locale.bind(NS); } catch (e) { void e; }
      }
      // Keep a working translator even if locale service is unavailable.
      var fallbackT = function (key) { return (zh[key] !== undefined ? zh[key] : key); };
      var getT = function () { return typeof t === 'function' ? t : fallbackT; };

      try { applyFeatures(); } catch (e) { void e; }
      // Diagnostics are opt-in: the per-report DOM counters, PerformanceObservers and
      // MutationObserver are useful for profiling but are not needed for normal use.
      // Enable explicitly with localStorage['dsh-mt-perf-win11:diagnostics'] = '1'.
      // Hot-path deep instrumentation (layout/timer wrappers) additionally requires
      // localStorage['dsh-mt-perf-win11:deep-diagnostics'] = '1' and is off by default
      // even when lightweight diagnostics are enabled.
      try {
        if (window.localStorage && window.localStorage.getItem('dsh-mt-perf-win11:diagnostics') === '1') startDiagnostics();
      } catch (eDiag) { void eDiag; }
      try { ctx.effect(function () { return disposeFeatures; }, NS + ': renderer relief'); } catch (e) { void e; }

      var Panel = makePanel(getT);
      var slots = ctx && ctx.slots ? ctx.slots : (typeof ctx.get === 'function' ? ctx.get('slots') : null);
      if (slots && typeof slots.inject === 'function' && typeof slots.register === 'function') {
        try {
          slots.inject('settings.section', function () {
            return slots.register({
              name: 'settings.section',
              id: NS,
              order: 940,
              label: function () { return getT()('title'); },
              locale: NS
            }, Panel);
          });
        } catch (e) { try { console.warn('[dsh-mt-perf-win11] settings slot failed', e); } catch (err) { void err; } }
      }
    }

    exports.name = NS;
    exports.inject = ['slots', 'locale'];
    exports.apply = apply;
    try {
      Object.defineProperty(exports, '__adaptive', {
        value: {
          defaults: ADAPTIVE_DEFAULTS,
          createPolicy: adaptiveCreatePolicy,
          createScheduler: adaptiveCreateScheduler,
          isChunkEnvelope: adaptiveIsChunkEnvelope,
          extractStreamId: adaptiveExtractStreamId
        },
        enumerable: false
      });
    } catch (eExport) { void eExport; }
    try {
      Object.defineProperty(exports, '__diagnostics', {
        value: {
          deepKey: DEEP_DIAGNOSTICS_KEY,
          deepDiagnosticsEnabled: deepDiagnosticsEnabled,
          diag: diag,
          deep: deep
        },
        enumerable: false
      });
    } catch (eExportDiagnostics) { void eExportDiagnostics; }
    return module.exports;
  }
});
