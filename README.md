# dsh-mt-perf-win11

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

面向 **Windows 11 + Intel 第 12 代及以后 CPU（含 P-core / E-core 混合架构检测）** 的 DeepSeek Harness 性能插件（`1.0.1`，Host + Client 双端）。

目标环境：DSH `0.4.0-alpha.1`，Host Node `24.22.3`，Windows 11（`10.0.22631`）；支持 **Intel 第 12 代及以后 CPU**，混合架构下按 WMI 返回的物理/逻辑核计算 P/E 拓扑。

## 1. 全网调研结论

| 已发布方案 | 能力 | 能否修复本机根因 |
|---|---|---|
| `@argszero/cordis-plugin-session-query-read-guard` `0.1.0` | 只监控 `ctx.sessionQuery` 的 O(session) 读循环并归因（超 25 次/10 秒或单次 ≥250 ms 才报告），明确不改变行为 | 否，只诊断 |
| `dsh-perf-boost` `0.2.5` | 纯客户端渲染优化：长对话 `content-visibility`、隐藏暂停 rAF/定时器、空闲降帧、后台资源回收、会话列表节流 | 部分：完全没碰 Host `readEvent` / `snapshotLive` 整会话拷贝 |
| `dsh-fork-perf` | 只修 fork 路径的零拷贝与 `initForFast` | 否，旧 fork 路径 |
| `dsh-rust-optimize` `0.4.0` | Rust N-API 加速，需要大量 cold sessions；`engines.dsh` 只支持 `0.3.x` | 否，不兼容 `0.4.0-alpha.1` |
| `dsh-fast` / `dsh-perf-hud` / `dsh-unlag` | 诊断、HUD、刷新按钮 | 否 |
| `dsh-vision-router` 2.2.0 bug | 自身每步对每 event 调 `readEvent` 导致 O(N × session)；2.2.1 已改自身调用 | 否，本机是 DSH 核心 `readEvent` 本身 |

结论：npm、GitHub、web 均没有直接替换 `SessionCorpus.load() → snapshotLive()` 整会话克隆的 DSH `0.4.0-alpha.1` 现成插件，因此自研本插件。

## 2. 根因（已实测定位）

调用链：

```text
DSH /api/present.open（交付卡片点击等）
  → readTarget()
  → ctx.sessionQuery.readEvent({ sessionId, seq, before, after })
  → SessionQueryEngine._readEvent()
  → SessionCorpus.load() → snapshotLive(live)
  → structuredClone(session.header) + session.snapshotEvents().map(e => structuredClone(e))
  → 仅切片取 [seq-before, seq+after] 窗口
```

`readEvent` 契约只返回一条事件及有限上下文，但官方实现先把**整个实时会话**做一次 `structuredClone`。在 20,455 条事件、解压约 100 MB 的会话上，单次调用阻塞 Host 主线程 **0.5–2.26 秒**；期间 Host 所有 HTTP、其他会话、设置面板全部冻结。渲染端同时承载同等规模会话，形成 CPU 争抢造成的连续卡顿。

## 3. 插件实现

### 3.1 Host `readEvent` 窗口化快速路径

- 仅包装公开的 `ctx.sessionQuery.readEvent`，不修改 `app.asar` 或 DSH 核心文件。
- 对实时会话（`ctx.sessions.get(sessionId)`）：
  - 用 `live.seq` O(1) 拿到事件总数；
  - 用 `live.snapshotEvents(startSeq, endSeq + 1)` 只切请求窗口；
  - 只对 `target` 与窗口内事件 `structuredClone`，并按官方 `adoptSessionEvent` 规则冻结 `user/message` 的 `data` 及 `developer/system/assistant/tool/result` 的 `data.message`；
  - 返回与官方同形：`{ session, inheritedEventCount, target, events, startSeq, endSeq }`。
- 冷会话、持久化会话、非法窗口、非整数 `seq`：自动回退原方法；缺事件抛 `name = SessionQueryError`、`code = SESSION_QUERY_EVENT_NOT_FOUND`。
- 支持 `before/after` 上限 `readWindowMax`（默认 50，与 DSH `SESSION_QUERY_READ_WINDOW_MAX` 一致）。
- 插件卸载/禁用时恢复原 `readEvent` 与符号标记。

### 3.2 Intel 第 12 代及以后 P/E 核感知的后台 worker 池

- 先同步启发式 `detectTopologySync()`；随后异步执行 Windows CIM/WMI（`Get-CimInstance Win32_Processor`）拿权威物理核/逻辑核数并覆盖。
- Intel 第 12 代及以后混合架构中 P-core 带超线程：`P = logical − physical`，`E = physical − P`；最终以 WMI 返回的拓扑为准，不绑定具体 CPU 型号。
- 后台 worker 上限 = `min(maxBackgroundWorkers=4, 最高 16, E 核数)`（有 E 核时用 E 核数；非混合架构 `max(1, logical-2)`）。
- 懒创建 `worker_threads` 池：按需 spawn、任务队列、`idleMs=30000` 空闲退出、120 s 任务超时、worker 崩溃回退。
- 任务类型（全部重型工作在 worker 内）：
  1. `scan-sessions`：扫 `~/.dsh/sessions` 下 `session.v*.jsonl(.zstd)`，筛出 `≥ 8 MB` 且 10 分钟内未修改的冷日志，按修改时间倒序取前 10 个、总量 ≤ 400 MB；
  2. `warm-file`：4 MB 分块顺序只读入内存，触发 Windows 文件系统缓存预热；每块后暂停 8 ms 避免抢占主线程磁盘 I/O；
  3. `bench`：整数循环微基准/自检。
- warmup 默认延迟 15 s 启动，扫描 `file` 选择后并行派发给池；重载或修改设置后 `restart()`/`trigger()` 可重新调度。

### 3.3 渲染端轻量减负（客户端可选开关）

- **实验项（默认关闭）长对话省渲染**：对命中列表子的项添加 `dsh-mtp-cv`；启用时仅对 `:not([hidden])` 项用 `content-visibility:auto`，保留 `hidden` 的原生隐藏语义，不再嵌套覆盖 `pre`。2026-12-25 实测未消掉大会话流式期间的 0.4–0.8 s 主线程长任务，因此 `lazyList` 默认改为 `false`，仅在设置页手动开启做实验。根因是 React 4,000+ 组件重渲染与 631 行常驻 DOM，不是单纯缺 `content-visibility`。
- **窗口隐藏时暂停 rAF**：包装 `requestAnimationFrame/cancelAnimationFrame`，隐藏期间队列挂起，`visibilitychange` 回前台一次性 flush。
- 只添加 class/CSS/包装函数，卸载或关闭开关时清理/还原。流式输出期间（检测到 `[aria-busy="true"]`/`[data-streaming="true"]`）跳过列表扫描 1.8 s，避免和流式渲染抢主线程。

### 3.4 交互优先自适应流调度（默认开启）

- **位置**：`client.js` 的 `adaptiveCreatePolicy` / `adaptiveCreateScheduler`；包装 `ctx.remote.streams.receive/send` 实例方法，不改 `app.asar`、不改 `WebSocket.prototype`、不影响 HTTP RPC。
- **只压可延迟瞬态帧**：仅 `session/follow` 上合法的 `assistant-stream/chunk` 在用户输入/点击/触摸/滚动态可暂存；`start/end/error/snapshot/event`、`session/control`、`$events`、工具完成/结算、未知流全部即时。barrier 按逻辑流隔离：同流 barrier 先按原顺序冲刷该流暂存帧；其它流的 control/projection 帧不会提前释放会话流。
- **原帧零改写**：队列保存原始 JSON 文本与原 socket，释放时仍调用原 `mux.receive`；不合并/不重排序/不改 `revision/index`，交给 DSH 自己的协议校验与状态机。队列上限 512 帧 / 1 MiB，超限先冲刷旧批。
- **动态压力回路**：监听 LoAF（回退 longtask）+ Event Timing 慢交互 + rAF 帧间隔 + 同步 flush 耗时 + DOM 节点数；压力按 7 s 衰减，服务时间估计按 18 s 衰减。`stress = pressure + sizeBias` → `calm/guarded/critical` 连续插值：交互静默窗 120–340 ms、活跃最长扣留 7–12 s、空闲合批窗口 0–5000 ms（随实测长任务时长放大）、DOM 规模在 >4500 到 18000 节点间给最多 0.32 基线偏置。
- **交互期释放顺序**：活跃期优先零提交；同流 durable/end/error 立即冲刷该流；连续交互超过 `maxHold` 释放整批一次；交互停止后等 `quietMs` 释放一次，之后新帧按动态 `batchMs` 合批，直到压力衰减回健康再恢复直通。
- **回滚**：设置页「交互优先自适应调度」复选框（默认开）即时恢复原 `mux.receive/send` 描述符；或 localStorage key `dsh-mt-perf-win11:client` 设 `interactiveScheduler:false` 后刷新；详细算法/参数/边界见 [`docs/adaptive-scheduling.md`](docs/adaptive-scheduling.md)。

### 3.5 设置页、HTTP 路由与诊断 API

- 客户端设置页槽位：`settings.section`，`id = dsh-mt-perf-win11`，`order = 940`，在「设置 → 多线程性能」。
- 页面每 2 s 轮询 `/api/dsh-mt-perf/status` 显示：WMI 拓扑、`readEvent` 总调用/快速命中/回退/平均/最大/累计跳过克隆数、worker 池运行数/上限/完成/失败/超时/排队/峰值耗时、预热阶段/进度/吞吐字节数；可切换 Host 与客户端开关，也支持「立即预热」。
- 路由（Host HTTP，`connection.fetch.register`，同源浏览器会话可用）：
  - `GET|POST /api/dsh-mt-perf/status` → 状态 JSON（`cache-control:no-store`）
  - `POST /api/dsh-mt-perf/config` → 白名单设置项更新 + 立即应用；`{ "warmupNow": true }` 立即预热
  - `POST /api/dsh-mt-perf/client-report` → 可选渲染端轻量诊断上报（默认不启动；需先在页面 localStorage 设置 `dsh-mt-perf-win11:diagnostics=1` 后重载）。V1.0.1 起，轻量诊断**不会**自动安装会包装布局 getter、rAF 与定时器并抓调用栈的深探针；后者必须另行设置 `dsh-mt-perf-win11:deep-diagnostics=1`，仅用于有明确起止时间的短时剖析，用完同时删除两个 key 并重载。
  - 当前运行实例 `routesRegistered = 3`（状态 JSON 可查）
- 设置持久化：`~/.dsh/dsh-mt-perf-win11/config.json`（仅允许已知设置键，clamp 数值；优先级 `cordis.patch.yml 行配置 < config.json`）。
- 状态落盘：`~/.dsh/dsh-mt-perf-win11/status.json`，每 2 s 原子写（`tmp + rename`），仅诊断用，写失败不抛到 Host 请求。
- Host 诊断 API（全局符号，Inspector `Runtime.evaluate` 可访问）：

```js
const api = globalThis[Symbol.for('dsh-mt-perf-win11.api')];
api.status();                       // 同 status.json
await api.benchmarkRead(sessionId, seq, { before: 2, after: 2 });
// 真机对比：同时调用 fast 路径与保存的 originalReadEvent，返回 fastMs/originalMs/speedup/identical
await api.probeRead(sessionId, seq, { before: 2, after: 2 });
// 调用已安装的包装器 target.readEvent，返回 statsDelta/totalStats，验证在线 wrapper 路径计数
api.warmupNow();                    // 触发预热
await api.flush();                  // 立即写状态文件
api.describeTopology();
```

## 4. 文件结构

```text
dsh-mt-perf-win11/
├─ package.json          # bundle/client manifest（dsh.bundle.patch + dsh.client）
├─ cordis.patch.yml      # 插入 id/name=dsh-mt-perf-win11 的默认配置
├─ index.js              # Host 插件入口：readEvent 包装、worker池、warmup、HTTP路由、状态落盘、诊断 API
├─ client.js             # Web 客户端：设置页 + 自适应交互调度 + 隐藏暂停 rAF + 可选实验项
├─ lib/topology.js       # P/E 核拓扑公式、os.cpus 启发式、WMI 查询、worker 数计算
├─ lib/fast-read.js      # 窗口化 readEvent 快速路径、深冻结、错误构造
├─ lib/worker.js         # worker 线程任务：scan-sessions / warm-file / bench
├─ lib/worker-pool.js    # worker_threads 池：队列、超时、空闲回收、崩溃处理
├─ lib/warmup.js         # 冷大会话扫描与分块预热的调度
├─ lib/settings.js       # 默认值、行配置 + config.json 合并、白名单更新
├─ locale/zh.json        # 插件元数据（中文）
├─ locale/en.json        # 插件元数据（英文）
├─ icon.svg              # 64x64 P/E 核芯片图标
├─ docs/DETAIL.md        # 详细实现与验证说明
├─ docs/adaptive-scheduling.md # 交互优先自适应流调度：算法、参数、验证、回滚
├─ README.md             # 本文件
├─ LICENSE               # MITNC-1.0（LicenseRef-MITNC-1.0）
├─ scripts/check.mjs     # 全部 JS 语法检查
└─ test/                 # node:test 单测 + 基准脚本
   ├─ topology.test.mjs
   ├─ fast-read.test.mjs
   ├─ worker-pool.test.mjs
   ├─ adaptive-scheduler.test.mjs
   └─ bench-fast-read.mjs
```

## 5. 安装 / 在线状态 / 验证

### 5.1 安装

```js
plugin_manager({ action: "install_bundle", target: "<abs path>/deliverables/dsh-mt-perf-win11" })
```

安装后本机 profile（`C:\Users\oxyge\.dsh\profiles\desktop\package.json`）已包含：

- `dependencies["dsh-mt-perf-win11"] = "link:C:/Users/oxyge/Documents/deepseek-harness/default-workspace/deliverables/dsh-mt-perf-win11"`
- `dsh.profile.bundles` 末尾包含 `"dsh-mt-perf-win11"`

重新组合/重载：`plugin_manager({ action: "set_plugin", target: "include:dsh-mt-perf-win11", enabled: true })`（即使已启用也会重新组合；本地 link 目录文件改动在下次重组合时加载）。返回 `application: "applied"`；`warnings` 里 `llm-pi-ai`、`dsh-suite-*` 重复路由警告是 profile 既有 bundle 组合冲突，与插件无关。

### 5.2 本机运行实测（2026-12-25）

- **插件在线**：Host PID `64268`，`status.json` 中 `plugin=dsh-mt-perf-win11`、`version=1.0.0`、`uptimeSec` 正常增长。
- **拓扑（WMI 权威）**：支持 Intel 第 12 代及以后 CPU；WMI 返回物理/逻辑核后计算 `pCores/eCores/isHybrid`，`source="wmi"`、`topologyRefined=true`，不预设具体 CPU 型号。
- **worker 池首轮预热**：扫描 `286` 个会话文件，筛出 `9` 个大会话日志（共 `143,760,919` 字节 ≈ 137.1 MiB），9/9 完成、0 失败，warmup `elapsedMs=313`；池 `spawned=4, completed=10, failed=0, timedOut=0, threadIds=[6,7,9,8]`，`maxMs=215`。空闲 30 s 后 4 个 worker 自动退出（`terminatedIdle=4`）。
- **离线单测**：`node --test test/` → **33 passed / 0 failed**（17 项在 `adaptive-scheduler.test.mjs`），覆盖通用混合拓扑公式（以合成物理/逻辑核夹具校验 P/E 推导，不绑定具体 CPU 型号）、非 SMT、WMI 真机查询、readEvent 窗口结果 JSON 与官方 stock 完全等价、缺失事件错误码、snapshot 追加失效、worker 并行与任务错误处理、scan/warm；以及自适应流调度的压力策略、同流/跨流 barrier、无丢帧保序、队列上限、LoAF 反馈、隐藏/卸载恢复。
- **离线合成基准**：`node test/bench-fast-read.mjs 20000 2000 3`（20k 事件、约 38.1 MiB）→ stock `avg 65.18 ms`，fast `avg 0.04 ms`（0.03–0.05 ms），约 **1675.7×**；克隆事件 stock≈20001 → fast=5 + header。
- **真机实时会话基准**（Inspector 调 `benchmarkRead`，同一请求 `{sessionId, seq:200, before:2, after:2}`）：

```json
{"sessionId":"session-2535417b-7d6b-465b-bd60-298630459d5d","seq":200,"totalEvents":21196,"before":2,"after":2,"windowEvents":5,"fastMs":0.763,"originalMs":1299.069,"speedup":1703.3,"identical":true}
```

- **在线 wrapper 实测**（重新组合后调 `probeRead` 走已安装的 `target.readEvent`）：

```json
{"elapsedMs":0.755,"windowEvents":5,"targetSeq":200,"headerId":"session-2535417b-7d6b-465b-bd60-298630459d5d","statsDelta":{"calls":1,"fastCalls":1,"fallbackCalls":0,"eventsCopied":5,"eventsSkipped":21338,"errors":0}}
```

- **设置入口**：打开 DSH「设置」可见左侧导航「多线程性能」（由 `client.js` 的 `settings.section` 注册）。
- **自适应调度真机采样（2026-12-25，DSH运维大会话 16,286–17,958 DOM）**：`plugin.adaptive` 确认 `observerCount=2`、`loafSupported=true`；一次快照 `chunksIn=311, deferredFrames=311, flushedFrames=311, batches=16, maxQueueFrames=56, maxObservedDelayMs=1106.1 ms, maxSyncFlushMs=0.2 ms, jankEvents=22, serviceMs≈570 ms, stress=1.0, batchMs≈1425 ms`。压力回路与交互期暂存真实生效；完整 A/B 因测试期间桌面窗口被用户切走触发 `hidden` 冲刷，未得到无干扰的端到端延迟百分比，不能据此声称具体提速倍数。已知边界见 `docs/adaptive-scheduling.md` §7（单次 DSH 快照提交仍可能 400–900 ms；后续应包装 `uiConversation` 的 publish/flush）。
- **未完全验证项（如实标注）**：设置面板的具体指标渲染、三个 Host 开关点击、渲染端 `content-visibility`/隐藏 rAF 的浏览器长稳效果未在本轮做完整截图/计时验证；`client.js` 已通过 `node --check` 与 33 项单测。如面板数字不刷新，先看 `/api/dsh-mt-perf/status` 是否 200（无登录 cookie 的 curl 会得 401，用浏览器同源 fetch 或面板查看）。

## 6. 配置项（默认值）

| 键 | 默认 | 说明 |
|---|---:|---|
| `fastReadEvent` | `true` | 启用 `readEvent` 窗口化快速路径 |
| `workers` | `true` | 启用后台 worker 池 |
| `maxBackgroundWorkers` | `4` | worker 池上限（仍受 E 核数与内部最高 16 限制） |
| `warmupEnabled` | `true` | 启用大会话日志预热 |
| `warmupDelayMs` | `15000` | 启动后延迟预热毫秒数 |
| `warmupMinBytes` | `8388608` (8 MB) | 入选冷会话最小日志大小 |
| `warmupMaxSessions` | `10` | 单轮最多预热会话数 |
| `warmupMaxBytes` | `419430400` (400 MB) | 单轮预热总字节上限 |
| `warmupChunkBytes` | `4194304` (4 MB) | 单次 `read` 块大小 |
| `warmupPauseMs` | `8` | 每块后暂停毫秒 |
| `workerIdleMs` | `30000` | worker 空闲退出毫秒 |
| `statusIntervalMs` | `2000` | `status.json` 落盘间隔毫秒 |
| `readWindowMax` | `50` | `readEvent` 前后窗口允许最大值（与上游常量一致） |
| `interactiveScheduler`（客户端 localStorage） | `true` | 交互优先自适应流调度开关；关闭即时 flush 并恢复 mux 原实例方法 |

## 7. 回滚与卸载

1. **临时停用（保留依赖和配置）**：
   `plugin_manager({ action: "set_plugin", target: "include:dsh-mt-perf-win11", enabled: false })`
   或在前台设置面板关闭 Host 侧开关。停用后 `readEvent` 自动调用恢复的原实现，worker 池关闭。
2. **从 profile 卸载**：
   `plugin_manager({ action: "remove_bundle", target: "dsh-mt-perf-win11" })`
   这会移除 `dsh.profile.bundles` 行并卸载包；注意 DSH 的 pnpm 卸载也会重排 node_modules，操作后按 7.1 核对。
3. **连 profile 文件一起回退**：安装前手动快照 ID `20261225-142340-85fd`（7 文件）；`undo_restore({mode:"id", snapshot_id:"20261225-142340-85fd"})`。该快照录制于安装前，其中 `desktop/package.json` 的 `dsh-soul-md` 依赖为 `0.17.0`（当时 node_modules 实际为 0.18.0）；若回到该快照并想保持 0.18.0，需按 7.1 重新钉住版本。
4. **源码零副作用**：插件所有文件都在本目录；profile 中只新增了 `link:` 依赖、bundle 清单项与 `.dsh` 下状态/配置文件；可整目录删除并重装。
5. **安装/卸载事故恢复手册（本机 14:24 实际踩过）**：
   - pnpm 在 `nodeLinker: hoisted` + 旧插件未入 dependency tree 时，会把下列 11 个仍在 `bundles` 里的旧插件目录移入 `node_modules\.ignored`：`dsh-aio-ui-compat,dsh-compact,dsh-eac-core-bridge,dsh-eac-locale-compat,dsh-file-drop-eac,dsh-plugin-shield,dsh-rightbar-no-fullscreen,dsh-settings-scroll-fix,dsh-think-zh-expand-eac,dsh-viewport-lock,eac-plugin-suite`。如果安装后出现 `dsh-compact` 等 `ModuleNotFoundError`，逐个把 `.ignored/<name>` 移回 `node_modules/<name>`，确认空后删 `.ignored`。
   - pnpm 的 supply-chain `minimumReleaseAge` 曾把依赖范围 `0.17.0` 的 `dsh-soul-md` 装成 0.17.0（即使 node_modules 原为 0.18.0）；恢复命令：
     `node "<primary-runtime>/pnpm/bin/pnpm.mjs" add dsh-soul-md@0.18.0 --save-exact --dir "C:\Users\oxyge\.dsh\profiles\desktop"`
     成功后重跑 `scripts/dsh-plugin-ui-patches/patch_undo_hover_persona.py` 的 soul-md 段（给 `.__sm_switchSelect` 加宽到 240px，标记 `@@persona-select-width-fix@@`）并 `node --check ...\dsh-soul-md\client.js`。
   - 修改了 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 追加 `dsh-soul-md@0.18.0`，防止下次 pnpm 操作再降级。
   - 事故前后 profile `package.json`/`pnpm-lock.yaml` 备份在 `default-workspace/tmp/incident-backup-20261225/`。

## 8. 已知边界与注意事项

- 快速路径仅覆盖**实时会话**的 `readEvent`；冷会话加载、持久化读取仍走原 `SessionCorpus.load()`。
- 通过 `sessions.get` 直接访问 live Session 的内部 `snapshotEvents/get seq` 公开方法；DSH 若改这些 API，包装器在异常时回退原 `readEvent`（`errors` 计数增加）。
- `tryReadLiveEvent` 对 live 日志中的事件不再重复跑 `adoptSessionEvent()` 的全量 schema 校验（它们来自已验证的 live log），只做窗口克隆 + 消息深冻结；结果形状与官方对拍一致。
- 缺事件错误是一个 `Error`，`name='SessionQueryError'`、`code='SESSION_QUERY_EVENT_NOT_FOUND'`，不是导入的 `SessionQueryError` 类实例；按 `code` 判断的调用方兼容，若严格用 `instanceof` 的调用方需要留意。
- 运行时通过 linked 本地目录安装，DSH 重新组合时用 `set_plugin` 即可热加载修改，无需重启 DSH；`app.asar` 全程未被修改。
- 客户端渲染优化属于辅助项，长稳/布局影响未做完整浏览器回归；如果遇到滚动跳动或布局异常，在面板关闭「长对话省渲染」即可即时还原（无需卸载）。
- V1.0.0 的轻量诊断开关会隐式安装深探针。2026-12-25 现场在 16k DOM 的父会话上，诊断开着时观测到 `longTaskMaxMs=229079.1`、`loafMaxBlockingMs=228951.6`、`inputMaxDurationMs=260504`、`maxObservedDelayMs=61038.1`；这些是含深探针开销的实测值，不能当作纯生产基线。关闭诊断并重载后渲染进程工作集约从 790 MB 降到 417 MB，3 秒 CPU 采样约 8.8% 单核。V1.0.1 修复的是**观测器误加重**；大会话里 React/样式/布局单次提交数百毫秒到数秒的根因仍受 DSH 内部提交粒度限制，传输层调度无法中断已经开始的同步提交。

## 9. 许可证

[MITNC-1.0](LICENSE)（MIT + NO CLAUDE；SPDX：`LicenseRef-MITNC-1.0`）。完整条款、Excluded Party 定义、通知保留与免责声明见 [LICENSE](LICENSE)。

本仓库的代码、文档、发行包与构建产物均以该许可证声明。已发布的 npm `1.0.0` 历史版本保持其原始 MIT 授权；本地修复包 `1.0.1` 与后续版本按 MITNC-1.0 发布。
