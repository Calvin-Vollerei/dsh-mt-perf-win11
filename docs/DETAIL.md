# dsh-mt-perf-win11 — 使用与实现说明

面向 **Windows 11 + Intel 第 12 代及以后 CPU（含 P-core / E-core 混合架构检测）** 的 DeepSeek Harness 性能插件。

## 解决的问题

DSH `0.4.0-alpha.1` 的 `sessionQuery.readEvent()` 每次读一条事件，都会调用 `snapshotLive()`：

```text
readEvent() → _readEvent() → SessionCorpus.load() → snapshotLive()
snapshotLive() = structuredClone(header) + session.snapshotEvents().map(e => structuredClone(e))
```

即 **读一条 = 深拷贝整个实时会话**。本机实测 20,455 事件 / 约 100 MB 解压内容的会话，单次会阻塞 Host 主线程 0.5–2.26 秒；点击「已交付文件」卡片（`/api/present.open`）或任何触发 `readEvent` 的 UI 操作都会卡住全部交互。

## 插件做了什么

### 1. Host 主线程：`readEvent` 窗口化快速路径

拦截公开的 `ctx.sessionQuery.readEvent()`：

- 实时会话：O(1) 读 `session.seq`，只调用 `session.snapshotEvents(startSeq, endSeq + 1)` 截取请求窗口，**仅对目标事件和前后上下文执行 `structuredClone`**；返回结构与官方一致：`{ session, inheritedEventCount, target, events, startSeq, endSeq }`，并同样冻结消息负载。
- 冷会话、持久化会话、非法窗口、非整数 seq：自动回退原实现。
- 缺事件时抛出同 code 的 `SessionQueryError`（`SESSION_QUERY_EVENT_NOT_FOUND`）。
- 卸载插件时无条件恢复原方法；不改 `app.asar`，不改核心文件。

### 2. Intel 第 12 代及以后 P/E 核感知的后台 worker 池

- 同步启发式根据 `os.cpus()` 先得到拓扑；随后通过 Windows CIM/WMI `Win32_Processor` 拿到权威的物理核 / 逻辑核数。
- Intel 第 12 代及以后混合架构中 P 核带超线程：`P = 逻辑核 − 物理核`，`E = 物理核 − P`；以 WMI 返回的物理/逻辑核为准，不绑定具体 CPU 型号。
- 后台任务使用 **E 核数量为并发上限** 的 `worker_threads` 池（默认最多 4 个 worker，按需创建，空闲 30 秒自动回收）。P 核 / 主线程留给 Host 与渲染交互。
- 后台任务：
  1. `scan-sessions`：在 worker 内扫描 `~/.dsh/sessions` 下的大日志（默认 ≥ 8 MB、跳过 10 分钟内改动的活跃文件）。
  2. `warm-file`：按 4 MB 分块顺序读取选中日志到系统文件缓存，只读；单 worker 读 4 MB 后暂停 8 ms，避免抢占交互 I/O。
  3. `bench`：诊断/自测用的 CPU 微基准。
- 所有重型列表扫描、文件读取都在 worker 线程内执行，主线程只做结果聚合与状态 JSON 落盘（`~/.dsh/dsh-mt-perf-win11/status.json`）。

### 3. 渲染端减负（可单独开关）

- **长对话省渲染**：对 `[data-slot="conversation.session"]`、`[data-slot="conversation.messages"]` 等长滚动列表容器添加 `dsh-mtp-cv` 类，用 CSS `content-visibility: auto; contain-intrinsic-size: auto var(--dsh-mtp-cis, 220px)` 跳过视口外消息的布局/绘制；保留末尾 4 项、`aria-busy="true"` 项与代码块策略。容器扫描用贪心路径（每层取子节点最多者），不遍历整棵 DOM，且流式输出/隐藏时跳过。
- **窗口隐藏时延迟 requestAnimationFrame 回调**：不阻塞渲染，回到前台一次性 flush。

所有渲染端改动只添加 class/CSS/包装函数，插件卸载或关闭开关时还原。

## 配置与状态

| 文件 | 作用 |
|---|---|
| `~/.dsh/dsh-mt-perf-win11/config.json` | 设置页修改后的开关持久化 |
| `~/.dsh/dsh-mt-perf-win11/status.json` | 周期写出的实时指标（拓扑、快速路径命中/耗时、worker 池、预热进度） |

`cordis.patch.yml` 默认配置：

```yaml
- insert:
    - id: dsh-mt-perf-win11
      name: dsh-mt-perf-win11
      config:
        fastReadEvent: true
        workers: true
        warmupEnabled: true
        warmupDelayMs: 15000
        maxBackgroundWorkers: 4
```

## 设置页

「设置 → 多线程性能」：
- 显示实际 WMI 拓扑（P/E 核、逻辑线程、来源）、`readEvent` 快速路径命中/回退/平均/最大/跳过事件克隆数、worker 池运行数/完成数/超时/峰值耗时、预热阶段与进度。
- Host 开关：`readEvent` 快速路径、后台 worker 池、大会话日志预热、立即预热。
- 渲染开关：长对话省渲染、隐藏时暂停 rAF。

路由与诊断：
- `GET|POST /api/dsh-mt-perf/status`：Host 状态 JSON（`routesRegistered` 字段可确认两条路由已注册）。
- `POST /api/dsh-mt-perf/config`：白名单设置更新与 `{warmupNow:true}` 立即预热。
- `globalThis[Symbol.for('dsh-mt-perf-win11.api')]` 暴露 `status / benchmarkRead / probeRead / warmupNow / flush / describeTopology`。`benchmarkRead` 直接对比快速路径与保存的原 `readEvent`；`probeRead` 调用已安装的包装器并返回 `statsDelta`。

## 验证方式

- `node --test test/`：16 项单元测试（拓扑公式、WMI、readEvent 等价性/边界/缺失事件、worker 池并行与预热扫描）。
- `node test/bench-fast-read.mjs [events] [textChars] [rounds]`：对比原版整会话 `structuredClone` 与窗口化快速路径。
- Host 运行期可通过 Inspector `Runtime.evaluate` 访问 `globalThis[Symbol.for('dsh-mt-perf-win11.api')]` 的 `benchmarkRead(sessionId, seq)` 做真机单次对比（仅诊断用，会触发一次原路径克隆）。

### 本机实测结果（2026-12-25，Host PID 64268）

- 拓扑：支持 Intel 第 12 代及以后 CPU；WMI 返回 physical/logical 计数 → `pCores/eCores/isHybrid/source="wmi"`，不预设具体 CPU 型号。
- 预热首轮：扫描 286 个会话文件，选 9 个大会话（143,760,919 字节），9/9 完成、0 失败，`elapsedMs=313`；worker 池 `spawned=4, completed=10, failed=0, timedOut=0, maxMs=215, threadIds=[6,7,9,8]`，空闲后 `terminatedIdle=4`。
- 合成基准（20k 事件、约 38.1 MiB）：stock 平均 `65.18 ms`，fast 平均 `0.04 ms`（0.03–0.05 ms），约 **1675.7×**。
- 真机 `benchmarkRead`（`session-2535417b-7d6b-465b-bd60-298630459d5d`, seq=200, before=2, after=2）：`totalEvents=21196, windowEvents=5, fastMs=0.763, originalMs=1299.069, speedup=1703.3, identical=true`。
- 真机已安装包装器 `probeRead`：`elapsedMs=0.755, windowEvents=5, statsDelta={calls:1, fastCalls:1, fallbackCalls:0, eventsCopied:5, eventsSkipped:21338, errors:0}`；`routesRegistered=2`。
- 设置面板「多线程性能」入口已在 DSH 设置侧栏实际显示；面板内部指标/开关点击与渲染端省渲染的长稳效果尚未做完整浏览器回归，`client.js` 仅做 `node --check`。

### 安装与回滚

- 通过 `plugin_manager` 的 `install_bundle` 安装；重载使用 `set_plugin` + `target: "include:dsh-mt-perf-win11", enabled: true`。
- 卸载：`plugin_manager` 的 `remove_bundle` + `target: "dsh-mt-perf-win11"`；或先 `set_plugin` 关闭。安装前手动快照：`20261225-142340-85fd`。
- 本机 pnpm 安装时曾把 11 个旧插件移入 `node_modules/.ignored` 并把 `dsh-soul-md` 从实际 0.18.0 降为 0.17.0；已将 11 个包移回、用 `pnpm add dsh-soul-md@0.18.0 --save-exact` 恢复（写入 `minimumReleaseAgeExclude`）、重打 soul-md 宽度补丁。详见 README 第 7.1 节。
