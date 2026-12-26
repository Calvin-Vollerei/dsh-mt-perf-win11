# 交互优先自适应流调度（V1.0）

适用范围：`dsh-mt-perf-win11@1.0.1` 客户端插件，DSH `0.4.0-alpha.1` / Electron / Windows 11。
实现位置：`client.js` 的 `ADAPTIVE_DEFAULTS`、`adaptiveCreatePolicy`、`adaptiveCreateScheduler`、`applyAdaptiveFeature`。

## 1. 要解决的问题

实测（2026-12-25，DSH运维大会话）确认卡顿不是 CPU、内存或 GPU 算力不足，而是渲染进程主线程上的单线程 React/样式/布局提交：

- 清空 React `PerformedWork` 标志后，静默约 4 秒仅 **15 个组件 fiber** 重渲染。
- 同一套统计在一次流式输出 + 工具更新约 21 秒窗口里记录了 **4,284 个组件 fiber** 重渲染（`ChatNodeSeat` 292、`ToolCallTree` 146、`SlotOutlet` 472 等）。
- 同期主线程长任务成簇 **300–800 ms**（偶发 1.4–3.2 s），输入事件在长任务后排队。
- 631 个 flowItem 中 507 个 `hidden="until-found"` 仍常驻挂载，整页 15–19k DOM、React fiber 约 3.5–3.85 万。
- 传输层每个模型 delta 一条 `assistant-stream/chunk`，客户端 `ClientAssistantStream.acceptFrame` 校验 attempt/revision/index 后生成 `assistant/live-chunk`，再经 `eventSource.append` 通知会话装配。

## 2. 设计约束

1. **协议不允许丢帧/改帧/合帧**：`ClientAssistantStream` 要求同一 attempt 的 `index` 严格连续；`SessionEventStream` 还校验 `revision` 连续。跳号会 `rebaseline`，错误帧会关闭 carrier。本插件只保存并原样重放原始 WebSocket 文本，绝不重算/合并 wire frame。
2. **只压可延迟的瞬态流**：唯一允许入队的是 `session/follow` 上的 `{type:"assistant-stream", frame:{type:"chunk", ...}}`。`start/end/error/snapshot/event`、`session/control`、`$events`、未知 endpoint、RPC 全部不延迟。
3. **按逻辑流保序**：`assistant-stream` 的 `start/end/event` 是同一 `streamId` 的 barrier；到达时只冲刷**该流**已暂存的 chunk，然后立即交付 barrier。其它流的 `projection/control` 帧不会冲刷会话流。
4. **不碰 app.asar**：在 `ctx.remote.streams`（`RemoteStreamMuxClient` 实例）上安装 own-property `receive`/`send` 包装，保存原型/描述符，卸载时精确还原；不改 `WebSocket.prototype`，不影响 HTTP RPC。

## 3. 运行结构

```text
WS text ──► mux.receive wrapper ──┬─ 非 chunk / 其它流 / 非法形状 ──► barrier
                                  │         └─ 先 flushStream(同 streamId)，再原样交付
                                  └─ 合法 assistant-stream/chunk
                                            ├─ 用户活跃 / 恢复中 / 有背压：入有界 FIFO
                                            └─ 完全空闲且压力低：直接交付
暂存 FIFO ──(交互结束 / 批窗口 / max-age / 队列上限 / barrier / 隐藏 / 卸载)──► originalReceive(原 socket, 原 raw)
```

- **活动信号**：`keydown,beforeinput,input,compositionstart/update/end,pointerdown,pointerup,click,wheel,touchstart,touchmove`（window capture/passive）；`pointermove` 仅在 `buttons!=0` 或触摸时计入；`scroll` 仅在最近 900 ms 有真实输入意图时计活动，避免流式自动滚动把系统永久锁在活跃态。
- **离开活跃**：最后一次活动后经过动态 `quietMs`（120–340 ms）。`visibilitychange → hidden`、`pagehide`、网关 generation 变更、插件禁用/卸载立即冲刷全部暂存。
- **barrier**：同 `streamId` 的 `start/end/error/event` 先冲刷该流暂存 chunk 再交付 barrier；跨流 barrier 只交付自身；无法解析 streamId 的坏帧保守地冲刷全部并原样交给原接收器复现协议报错。
- **有界队列**：`maxFrames=512`、`maxBytes=1 MiB`；超限先 `flushAll('cap')` 再入新帧；单帧超限直接放行。CPU 同步 flush 实测最大 0.4 ms（仅 `JSON.parse + inbox.push`，React 提交在后续任务）。

## 4. 自适应压力回路

```text
观测：LoAF duration / blockingDuration（旧浏览器回退 longtask）+ Event Timing 慢交互
      + rAF 最大帧间隔 + 同步 flush 耗时 + DOM 节点数
  ↓
压力 pressure：jank 增益 clamp((signal-30)/420*0.55, 0.02, 0.65)；
               慢输入 clamp((dur-40)/450*0.40, 0.015, 0.5)；同步 flush >8ms 微增益
               按 7 s 指数衰减；服务时间估计 serviceEwma 按 18 s 衰减
  ↓
有效压力 stress = clamp(pressure + sizeBias, 0, 1)
                sizeBias = clamp((nodes-4500)/(18000-4500),0,1)*0.32
  ↓
模式 calm < 0.22 ≤ guarded < 0.58 ≤ critical
  ↓
派生参数随 stress 连续插值
```

| 参数 | 默认 / 范围 | 说明 |
|---|---|---|
| `quietMinMs/quietMaxMs` | 120 / 340 ms | 最后输入后等待多久进入 idle 冲刷 |
| `maxHoldMinMs/maxHoldMaxMs` | 7000 / 12000 ms | 连续交互时最长扣留上限，避免永久饿死 |
| `batchMaxMs` | 220 ms | 空闲时的基础合批窗口 |
| `serviceBatchFactor` | 2.5 | 用观测到的 jank 时长乘因子放大空闲合批间隔，避免渲染时长占满间隔 |
| `maxBatchMs` | 5000 ms | 空闲批间隔硬上限 |
| `pressureDecayMs/serviceDecayMs` | 7000 / 18000 ms | 压力和服务时间估计衰减 |
| `drainGapMinMs/drainGapMaxMs` | 16–120 ms | 仅异常/残余队列恢复用间隔 |
| `maxFrames/maxBytes` | 512 / 1 MiB | 暂存硬上限 |
| `sizeNodesLow/sizeNodesHigh` | 4500 / 18000 | DOM 规模主动偏置阈值 |
| `calmThreshold/criticalThreshold` | 0.22 / 0.58 | 模式分界 |

**策略行为**：

- 低压力小会话：`stress≈0` → 空闲直接放行；一旦测量到长任务/慢输入，立刻升压进入 guarded/critical。
- 高压力大会话：DOM bias 先给 ~0.25–0.32 的保守基线；实测 400–900 ms 提交后 `serviceMs` 进入数百毫秒级，空闲合批窗口自动拉长到约 1–2 秒，大幅减少“每 token 一次 React 提交”。
- 用户活跃：暂存 chunk，不触发 React；连续键入超过 7–12 秒才释放一次完整批次，同流 barrier 立即释放；其它流控制帧不干扰。
- 完全空闲且压力衰减：批窗口逐步回到 0，恢复实时流式。

## 5. 回滚与开关

- 设置页：**设置 → 多线程性能 → 交互优先自适应调度**（`interactiveScheduler`，默认 `true`）。
- 关闭时 `applyAdaptiveFeature → stopAdaptive → runtime.dispose('disable')`：先冲刷待发帧，再清定时器/监听/观察器，恢复 `mux.receive/send` 原描述符。
- 紧急回滚：设置页取消勾选；或 `localStorage['dsh-mt-perf-win11:client']` 把 `interactiveScheduler` 设 `false` 后刷新；或禁用/卸载插件。
- 调试（仅 `localStorage['dsh-mt-perf-win11:diagnostics']='1'` 时启用）：Host API `setClientConfig({debug:{sessionId, adaptiveEnabled:false|true, adaptiveTest:{action:'activity'|'stop'|'flush', durationMs, intervalMs}}})`，状态见 `status.json → clientReport.report.plugin.adaptive`。
- **V1.0.1 诊断隔离**：`diagnostics=1` 只启用轻量计数器与 PerformanceObserver。会全量观察 DOM 变更、包装布局 getter/`getBoundingClientRect`/`requestAnimationFrame`/定时器并在部分定时器上抓栈的 `installDeepProbe()` 改为独立的显式开关 `localStorage['dsh-mt-perf-win11:deep-diagnostics']='1'`，默认关闭；仅设置旧开关不再隐式启用深探针。剖析结束同时删除两个 key 并重载，不要长时间留在大会话上。

## 6. 审计字段（`plugin.adaptive`）

`installed, enabled, active, recovering, framesIn, chunksIn, deferredFrames, flushedFrames, passthroughFrames, barrierFrames, barrierFlushes, malformedFrames, oversizedFrames, queueCaps, flushErrors, batches, queuedFrames, queuedBytes, maxQueueFrames, maxQueueBytes, maxObservedDelayMs, maxSyncFlushMs, pinnedExistingStreams, activeTransitions, jankEvents, longTaskCount, longTaskMaxMs, longTaskTotalMs, loafCount, loafMaxBlockingMs, loafStyleLayoutMs, inputEvents, slowInputEvents, inputMaxDurationMs, frameSamples, maxFrameGapMs, slowFrameGaps, observerCount, loafSupported, flushesByReason, lastFlushReason, lastError, pressure, sizeBias, serviceMs, stress, mode, flushMode:"all", quietMs, maxHoldMs, batchMs, drainGapMs`。

恒等式：`deferredFrames == flushedFrames + queuedFrames`（无 flushErrors 时）。`maxSyncFlushMs` 只测 `savedReceive` 同步调用耗时，不代表 React 提交耗时。

## 7. 验证与已知边界

- `node --test test/`：**38 passed / 0 failed**（V1.0.1），其中 `test/adaptive-scheduler.test.mjs` 17 项、`test/diagnostics-optin.test.mjs` 5 项，覆盖：
  - 策略：DOM bias、jank/service 增益、阈值单调性、压力衰减；
  - 仅合法 chunk 入队；barrier 先冲刷同流且字节级原样交付；**无关逻辑流 barrier 不冲刷会话流**；
  - 空闲 quiet 冲刷、连续活动 max-age 一次性整批冲刷（不切片）、空闲整批合流；
  - LoAF 后自动延长空闲批窗口、DOM 大小主动偏置；
  - frame/byte cap、单帧超限直通、坏帧/未知流/start-end barrier；
  - 自动滚动不误当活动、pointermove 无按键忽略；
  - hidden/pagehide/generation 冲刷；dispose 后帧全部交付、原 `receive/send` 恢复、监听与观察器断开、后续帧不再经过 wrapper。
- 运行时采样（2026-12-25，DSH运维大会话 16,286–17,958 DOM，Chrome LoAF observer 2 个生效）：
  - `17:24:14`：`chunksIn=311, deferredFrames=311, flushedFrames=311, batches=16 (barrier 8 / batch 8), maxQueueFrames=56, maxObservedDelayMs=1106.1 ms, maxSyncFlushMs=0.2 ms, jankEvents=22, serviceMs≈570 ms, stress=1.0, batchMs≈1425 ms` —— 传输入口全部入队、自适应压力回路生效。
  - 在启用/禁用/窗口切换与真实用户操作并发时采样存在噪声；一次 10 s 合成活动窗口（桌面窗口期间被切换到 hidden 触发 `hidden` 冲刷）没有形成完整可用的对比组，不能据此宣称端到端延迟下降百分比。真实用户操作与大会话前后 A/B 需在无界面抢占时复测。
- **已知边界**：插件只控制“何时把帧交给 DSH”，不改变 DSH 内部一次提交的成本。即使在空闲/barrier 一次性提交整批，DSH 每个快照提交仍可能产生 400–900 ms 长任务；在极端长流且持续交互时，barrier/最大持有到期仍会触发一次提交。要进一步降低交互抢占，下一层应包装 `ctx.uiConversation` 的 `BoundConversation.publish/flush`（报告见 `tmp/perf-research/render-priority-plan.md`），在交互窗口内推迟 `animation-frame` 发布而不延迟协议状态；这属于比本版传输层更侵入的改动，本版未启用。
- **V1.0.0 现场事故与 V1.0.1 边界**：20:27 的内置诊断抓取到单次主线程长任务 229,079.1 ms、LoAF blocking 228,951.6 ms、输入持续 260,504 ms、最大帧延迟 61,038.1 ms，队列峰值 512、触顶冲刷 32 次；当时 `deep.enabled=true`，DOM 约 15.8k–16.6k。关闭诊断并重载后，报告停止上传、工作集约 790→417 MB、CPU 采样约 8.8% 单核。V1.0.1 移除“轻量诊断隐式安装深探针”，但**不宣称已修复大会话本身的超长同步提交**：该事件含深探针开销，且没有保留下精确调用栈；后续需在深探针关闭的纯生产状态下采集 Chrome trace 定位 React/布局热点，再决定是否进入 `BoundConversation.publish/flush` 层。
