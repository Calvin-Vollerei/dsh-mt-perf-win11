# dsh-mt-perf-win11

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

面向 **DeepSeek Harness（DSH）** 的 Host + Client 双端性能插件（`1.0.5`）。

本插件只优化 DSH 自身的运行路径：减少大历史会话读取事件的重复拷贝、把后台预热移出主线程、按交互压力平滑流式更新节奏并把大积压切片到多帧排空、在页面隐藏时暂停无效的渲染调度。所有改动均通过 DSH 的插件、服务和客户端扩展点接入，不修改 DSH 内置文件。

## 1. 优化内容

### 1.1 Host `readEvent` 窗口化快速路径

DSH 的 `ctx.sessionQuery.readEvent` 只需要目标事件及有限上下文，但每次读取都可能对整场实时会话进行深拷贝。插件包装这个公开方法：

- 对实时会话用 `live.seq` 直接取事件总数；
- 只从 `live.snapshotEvents(startSeq, endSeq + 1)` 切出请求窗口；
- 只对目标事件与窗口内事件执行 `structuredClone`，并按 DSH 的规则冻结消息数据；
- 返回结构与官方实现一致：`{ session, inheritedEventCount, target, events, startSeq, endSeq }`；
- 冷会话、持久化会话、非法窗口与非整数 `seq` 自动回退原始实现；
- 插件停用或卸载时恢复原始方法与符号标记。

`before` / `after` 上限由 `readWindowMax` 控制，默认 `50`，与 DSH 自身的读取窗口上限一致。

### 1.2 后台预热与 worker 池

- 依据 CPU 拓扑计算后台 worker 上限，并在运行期按权威拓扑结果修正；不绑定具体 CPU 型号。
- 懒创建 `worker_threads` 池：按需创建、任务排队、空闲自动退出、任务超时与 worker 崩溃均有处理。
- 后台任务全部在 worker 内完成：
  1. `scan-sessions`：扫描大体积且近期未修改的会话日志，按修改时间与大小上限筛选；
  2. `warm-file`：分块顺序只读入内存，触发文件系统缓存预热，每块后短暂让出 I/O；
  3. `bench`：内置整数微基准与自检。
- 预热默认在启动延迟后运行，支持在设置页手动触发或重排。

### 1.3 交互优先自适应流调度（默认开启）

包装 `ctx.remote.streams.receive/send` 的实例方法，不修改核心文件、不触碰 `WebSocket.prototype`、不影响 HTTP RPC。

- 只有 `session/follow` 上合法的 `assistant-stream/chunk` 瞬态帧可被暂存；
- `start/end/error/snapshot/event`、控制帧、工具完成与结算、未知流帧一律即时；
- barrier 按逻辑流隔离，同流 barrier 先按原顺序冲刷该流暂存帧；
- 原始 JSON 文本与原始 socket 保持不变，不合并、不重排、不改协议序号，释放时仍交给 DSH 自己的校验与状态机；
- 通过 LoAF / longtask、Event Timing、rAF 间隔、同步 flush 耗时与 DOM 规模估算压力，在 `calm / guarded / critical` 间调整静默窗、最大扣留时间与空闲合批窗口；
- 队列有帧数与字节上限，超过上限先冲刷旧批；交互停止后尽快释放。
- **分帧有界切片排空（1.0.5）**：积压达到 `sliceThresholdFrames`（默认 48 帧）或 `sliceThresholdBytes`（默认 65536 字节）时，按 rAF 对齐切片排空，每片最多 `sliceMaxFrames`（默认 24）帧、至少 `sliceMinFrames`（默认 4）帧、同步预算 `sliceBudgetMs`（默认 6ms），预算用尽即让出到下一帧；切片期间仍维持 `maxFrames`/`maxBytes` 硬上限与 FIFO 顺序，barrier 到来先同步冲刷已暂存帧。
- **准确字节计量与严格 streamId 解析（1.0.5）**：队列字节按真实 UTF-8 计算（无 TextEncoder 时取每码元 3 字节上界），中文/表情帧不再被低估；streamId 只接受 DSH mux 正常序列化顺序的 `item/end/error` 顶层前缀，其它形式一律 null 走整队 barrier，不在超大非 chunk 帧上做全串扫描或 `JSON.parse`。
- **低频采样与空闲即停（1.0.5）**：rAF 帧间隔监视器只在仍有暂存帧时运行；DOM 体积采样间隔由 `sizeSampleMs` 控制（默认 15000ms，最小 1000ms）；`sizeSampleMs`、`sliceThresholdFrames`、`sliceThresholdBytes`、`sliceMaxFrames`、`sliceMinFrames`、`sliceBudgetMs` 可通过 `localStorage["dsh-mt-perf-win11:client"]` 调整。

关闭方式：设置页「交互优先自适应调度」复选框，或 `localStorage["dsh-mt-perf-win11:client"]` 中设 `interactiveScheduler:false` 后刷新，即可恢复原始 mux 实例方法。

### 1.4 渲染端轻量减负

- 页面隐藏时暂停挂起的 `requestAnimationFrame`，在 `visibilitychange` 回到前台时一次性冲刷；
- **自 1.0.2 起的修复（1.0.5 沿用）**：移除了会改变长列表离屏布局的实验性 `content-visibility:auto` 方案及其预取观察器。该实验可能让离屏行测量为 0 高度并在滚动时触发布局抖动，升级后即使旧配置里仍保存 `lazyList:true` 也会被强制关闭；
- 渲染端只做与 DSH 页面生命周期相关的调度与清理，卸载或关闭开关时恢复原始函数。

### 1.5 设置页与状态

插件在 DSH 设置中注册「多线程性能」分区，可查看：

- `readEvent` 调用次数、快速路径命中/回退、平均与最大耗时、累计跳过克隆的事件数；
- worker 池运行数/上限、完成/失败/超时、排队与耗时；
- 预热阶段、文件进度与累计字节数；
- 自适应调度压力、模式、排队帧数、批次数与最大观测延迟；
- 各 Host / 客户端开关与「立即预热」。

状态每 2 秒原子写入 `~/.dsh/dsh-mt-perf-win11/status.json`；配置保存在同一目录的 `config.json`，仅接受白名单键。

Host 路由：

- `GET|POST /api/dsh-mt-perf/status` → 当前状态 JSON；
- `POST /api/dsh-mt-perf/config` → 更新白名单配置并即时应用；`{ "warmupNow": true }` 立即预热；
- `POST /api/dsh-mt-perf/client-report` → 可选的渲染端轻量诊断上报。

### 1.6 诊断分层

- 轻量诊断：`localStorage["dsh-mt-perf-win11:diagnostics"]="1"`，只启用轻量计数、PerformanceObserver 与定期上报；
- 重型深探针：必须另外设置 `localStorage["dsh-mt-perf-win11:deep-diagnostics"]="1"`，默认关闭；其会包装布局读取、rAF 与定时器并采样调用栈，仅用于有明确起止时间的短时剖析。

## 2. 安装与兼容

- 需要 DSH `>= 0.4.0-alpha.1`；兼容范围以 `package.json` 的 `engines` 为准。
- 在 DSH 的插件入口安装并启用本包，或使用 `plugin_manager` 将该包加入 profile 的依赖与 `dsh.profile.bundles`，然后重新组合插件即可；重新加载插件不需要重启 DSH。
- 本插件不接受运行时 `app.asar` 修改，也不依赖任何其他插件。

## 3. 配置项

| 键 | 默认 | 说明 |
|---|---:|---|
| `fastReadEvent` | `true` | 启用 `readEvent` 窗口化快速路径 |
| `workers` | `true` | 启用后台 worker 池 |
| `maxBackgroundWorkers` | `4` | worker 池上限 |
| `warmupEnabled` | `true` | 启用大会话日志预热 |
| `warmupDelayMs` | `15000` | 启动后延迟预热毫秒数 |
| `warmupMinBytes` | `8388608` | 入选冷会话的最小日志大小（字节） |
| `warmupMaxSessions` | `10` | 单轮最多预热会话数 |
| `warmupMaxBytes` | `419430400` | 单轮预热总字节上限 |
| `warmupChunkBytes` | `4194304` | 单次读取块大小（字节） |
| `warmupPauseMs` | `8` | 每块后暂停毫秒数 |
| `workerIdleMs` | `30000` | worker 空闲退出毫秒数 |
| `statusIntervalMs` | `2000` | `status.json` 写入间隔毫秒数 |
| `readWindowMax` | `50` | `readEvent` 前后窗口允许最大值 |
| `interactiveScheduler`（客户端） | `true` | 交互优先自适应流调度开关 |
| `pauseHiddenRaf`（客户端） | `true` | 页面隐藏时暂停 rAF |

## 4. 验证

```text
node scripts/check.mjs     # 全部 JS/MJS 语法检查
node --test test/          # 49 项单元测试
node test/bench-fast-read.mjs   # 合成基准
```

单元测试覆盖：窗口化读取结果与原始实现一致、缺失事件错误码、实时快照追加与失效、拓扑推导、worker 池并行与错误处理、日志扫描与预热、自适应调度压力策略、逻辑流 barrier、无丢帧保序、队列上限、LoAF 反馈、页面隐藏/卸载恢复，以及大积压分帧切片排空、切片期间硬上限与 barrier、空闲即停监视 rAF、DOM 体积采样节流、streamId 严格解析、中文/表情 UTF-8 字节计量与切片期间 FIFO。

## 5. 边界与回滚

- 快速路径只覆盖实时会话的 `readEvent`；冷会话与持久化读取仍走 DSH 原始实现。
- 若 DSH 内部 API 变更，包装器异常时会自动回退原始 `readEvent` 并计入 `errors`。
- 自适应调度只延后可暂存的瞬态流帧，不改变协议顺序与持久化语义；遇到布局或交互异常可在设置页关闭对应开关。
- 回滚：在设置页关闭各项开关；禁用整个插件；或从 profile 移除 `dsh-mt-perf-win11` bundle 并删除 `~/.dsh/dsh-mt-perf-win11`。停用时所有被包装的方法恢复原始实现。

## 6. 许可证

[MITNC-1.0](LICENSE)（MIT + NO CLAUDE；SPDX：`LicenseRef-MITNC-1.0`）。完整条款见 [LICENSE](LICENSE)。
