# dsh-mt-perf-win11 1.0.6

## 本版定位

1.0.6 是面向 DeepSeek Harness（DSH）的 Host + Client 双端性能优化版本，也是 1.0.5 之后的公开更新。相对 1.0.5，本版新增**设置页一键核心补丁注入**：用户在「设置 → 多线程性能 → DSH 核心加速补丁」点击「核心补丁注入」后，插件自动备份并修改用户安装的 DSH 的 `resources/app.asar`，把窗口化历史跳转、历史 Markdown 脱水合、折叠组懒挂载与流式批处理补丁写入 DSH 内置客户端，**完全退出并重启 DSH** 后即可明显改善大会话快速跳转早期轮次时的体验。

常规 Host / Client 优化仍通过 DSH 插件、服务与客户端扩展点接入，不改 `app.asar`；**只有用户主动点击设置页「核心补丁注入」按钮后才会备份并修改 DSH 的 `resources/app.asar`**，注入后需完全退出并重启 DSH（修改前自动备份、写入或校验失败时尝试从备份恢复，未适配的核心版本拒绝注入）。

## 1.0.6 预发布补丁修订

- 支持范围统一声明为 **DSH 0.4.0-rc.1 及之后版本（本版本与后续更新版本）**，`engines.dsh` 为 `>=0.4.0-rc.1`；核心补丁当前针对已验证的 0.4.0-rc.1 核心 bundle，后续版本核心 bundle 哈希变化时显示「不兼容」并拒绝写入。
- 修正全部仍声称「不修改 / 不触碰 app.asar 或内置文件」的过时描述：常规优化不改 `app.asar`；仅用户点击设置页「核心补丁注入」按钮后备份并修改 `resources/app.asar`，完成后需完全退出并重启 DSH。
- 收紧核心补丁触发面：从公开插件 API（`globalThis` 符号与 `ctx.provide`）移除 `applyCorePatch` / `restoreCorePatch`；HTTP `apply` / `restore` 改为仅接受 `POST`，`status` 仅接受 `GET`；`POST` 必须携带设置页在点击前取得的一次性 `x-dsh-mt-perf-core-intent` 请求头并通过同源校验，使用后立即轮换。
- 文案去过度承诺：成功提示改为「请完全退出并重启 DSH 后生效」，回滚承诺改为「写入或校验失败时尝试从备份恢复」；`coreDesc` 说明大幅缓解大会话早期轮次跳转的高负载，不保证所有场景。

## 1.0.6 新增：DSH 核心加速补丁注入

### 注入内容（4 个内置客户端 bundle）

1. `dsh-api-session-controller/lib/client.js` — 会话控制器窗口化历史跳转：`loadThrough` 静默取页后只提交目标轮附近的有界窗口（至少 500 个事件、最多约 1200 个事件，尽量在 `turn/start` 截断），用 `installWindow` 替换可见窗口；从早期窗口向后跳转时先 `resync` 重开尾窗再定位。解决大会话点击「加载并跳转到第 1 轮」时一次性 prepend 全部历史导致的长时间无响应。
2. `dsh-client-ui-chat/lib/client.js` — 历史正文 Markdown 视口门控（已结算且 ≥320 字符的 assistant 正文离屏先渲染完整纯文本，进入视口 800px + idle 后再水合 Markdown/KaTeX）、已完成/折叠进程组懒挂载、flow-motion 批量测量/写入。
3. `dsh-client-ui-conversation/lib/client.js` — 窄 selector 订阅（避免整快照订阅导致无关重渲染）与 `settle-assistant` 逐帧结算。
4. `dsh-client-ui-renderer/lib/client.js` — slot/factory/scope 稳定订阅闭包，避免重复订阅。

### 设置页入口

- 位置：DSH「设置 → 多线程性能 → DSH 核心加速补丁」。
- 显示当前状态：`未注入（原始 DSH）` / `已注入` / `部分注入` / `不兼容` / `不可用`，并显示 `app.asar` 大小与备份路径（注入后）。
- 本卡片只有一个按钮「核心补丁注入」：未注入且版本校验通过时可点击；点击后自动完成备份→暂存→自检→写入→复检；已注入后按钮禁用并提示无需重复操作。
- 注入成功后提示：**请完全退出并重启 DSH 生效**（运行中的进程仍加载旧代码；冷重启后才会加载新 bundle）。

### 安全与回滚

- **版本锁定**：当前针对已验证的 DSH `0.4.0-rc.1` 核心 bundle（逐一校验 4 个原始 bundle 的 SHA-256 与文件大小）；支持范围为 DSH 0.4.0-rc.1 及之后版本（本版本与后续更新版本）。后续 DSH 版本若核心 bundle 哈希变化，状态显示「不兼容」并拒绝写入，不损坏安装（未宣称已对所有未来版本实测注入成功）。
- **自动备份**：写入前把原 `app.asar` 完整复制到 `~/.dsh/dsh-mt-perf-win11/core-backups/app.asar.<UTC时间>.bak`，校验 SHA-256 与大小后才继续；备份路径与前后哈希记录在 `~/.dsh/dsh-mt-perf-win11/core-patch.json`。
- **只追加 + 全量自检**：新 bundle 追加到数据区末尾，未修改条目的 offset/内容不变；暂存文件写完后重新解析头部，逐个校验 4 个目标条目的 SHA-256/大小/内容，比对除目标外的文件树完全一致，并对整个暂存 asar 计算 SHA-256；全部通过才覆盖 live `app.asar`。
- **失败回滚**：写入或写入后校验失败时会尝试用备份覆盖恢复原 `app.asar`；备份失败/空间不足/版本未知都会在写入前中止。
- **手动回滚**：完全退出 DSH，用备份文件覆盖回 DSH 安装目录下的 `resources\app.asar` 再启动。
- **修改范围**：DSH 安装目录内仅修改 `resources/app.asar`（且只在用户点击「核心补丁注入」后）；注入期间会在 `resources/` 下短暂创建 `app.asar.dsh-mt-perf-<pid>-<ts>.building` 暂存文件，并在结束时清理；插件数据目录（`~/.dsh/dsh-mt-perf-win11`）会写备份、`core-patch.json` 记录，以及常规的 `status.json` / `config.json`；不修改 DSH 自身配置文件、不安装计划任务、不启动常驻进程、不弹控制台窗口。

### 核心补丁验证摘要（本地开发时实测）

- 原始 `app.asar`（DSH 0.4.0-rc.1，`70b1a199…`）→ 注入后条目 SHA-256 全部等于打包资源（sessionctrl `0027b292…`、chat `947eca73…`、conversation `8aff6736…`、renderer `dc4d4f5a…`），4 个提取 bundle 均通过 `node --check`。
- 在一个 227 轮、42,397 事件的大型历史会话中点击「加载并跳转到第 1 轮」：旧版 6.4 秒后主线程停止响应 >30 秒只能强退；注入后 **4.54 秒到达第 1 轮**，跳转期间最长任务 **127ms**、无 stall、稳定后 DOM 3,945 节点；随后向前跳转到多个已加载/未加载轮次均可落到目标局部窗口。
- 以上为本地 DSH 0.4.0-rc.1 实测；当前核心补丁针对已验证的 DSH 0.4.0-rc.1 核心 bundle，后续 DSH 版本核心 bundle 哈希变化时显示「不兼容」并拒绝写入，不损坏安装（未宣称已对所有未来版本实测注入成功）。

## 1.0.5 已有能力（保留）

### Host 侧

- **`readEvent` 窗口化快速路径**：只截取并深拷贝请求目标事件及 `before/after` 上下文窗口，避免每次读取都对整场实时会话做 `structuredClone`；异常和冷会话自动回退原实现。
- **后台预热 worker 池**：把大体积会话日志扫描与分块预热移到 worker 线程，按可用 CPU 拓扑限制并发，队列、超时、空闲回收与错误路径均有处理。
- **状态与诊断分层**：轻量诊断只启用计数与 PerformanceObserver；重型深探针改为独立的显式开关，默认关闭。

### Client 侧

- **交互优先自适应流调度（默认开启）**：只对 `session/follow` 上可暂存的 `assistant-stream/chunk` 瞬态帧按交互压力延迟交付；控制/结算/错误/未知帧与其它流即时或整队冲刷；barrier 按逻辑流隔离，原始 JSON 文本、顺序与协议字段不变。
- **分帧有界切片排空**：积压达到 `sliceThresholdFrames`（默认 48 帧）或 `sliceThresholdBytes`（默认 65536 字节）时，按 rAF 对齐切片排空；每片最多 `sliceMaxFrames`（默认 24）帧、至少 `sliceMinFrames`（默认 4）帧、同步预算 `sliceBudgetMs`（默认 6ms）。切片期间仍维持队列硬上限、FIFO 与 barrier 先同步冲刷。
- **真实 UTF-8 字节计量**：优先 `TextEncoder`，无编码器时按每码元 3 字节上界；严格 streamId 顶层前缀解析，不在超大 snapshot 帧上全串扫描或 `JSON.parse`；帧间隔监视器空闲即停，DOM 体积采样默认 15000ms。
- **页面隐藏暂停 rAF**；回到前台一次性恢复。
- **修复长列表布局抖动**：移除实验性 `content-visibility:auto` 方案与预取观察器，旧配置 `lazyList:true` 也强制关闭。
- **许可证**：`LicenseRef-MITNC-1.0`；npm 上已发布的 1.0.0 保持其原始 MIT 声明不变。

## 验证

- `node scripts/check.mjs`：全部 JS/MJS 文件语法检查通过（含 vendor `lib/vendor/asar/pickle.js`、`integrity.js` 与 `lib/core-patch.js`）。
- `node --test test/`：**53 项通过、0 失败、0 跳过**（1.0.5 为 49 项，本版新增 `test/core-patch.test.mjs` 4 项：内置补丁资源 SHA/大小校验、缺失/损坏 asar 时状态与拒绝写入、无备份时 restore 拒绝）。
- 核心补丁注入器在原始 `app.asar` 副本上的集成验证（开发机）：状态 `not_injected` → `apply()` 约 2.2 秒 → 状态 `injected`，4 个目标条目哈希与打包资源一致、`node --check` 全部通过；第二次 `apply()` 返回 `alreadyInjected:true` 不重复写入；`restore()` 后 asar SHA-256 恢复为原始 `70b1a199…`。

## 升级与回滚

- 升级：安装 `dsh-mt-perf-win11@1.0.6` 并重新加载插件（无需立即重启）；在设置页点击「核心补丁注入」，成功后完全退出并重启 DSH。
- 回滚核心补丁：完全退出 DSH，将从 `~/.dsh/dsh-mt-perf-win11/core-backups/` 记录的备份文件覆盖回 `resources/app.asar` 后再启动。
- 回滚插件：在设置页关闭对应开关，或停用/移除本插件；停用后恢复所有被包装的 DSH 方法。
- 兼容：支持范围为 **DSH 0.4.0-rc.1 及之后版本（本版本与后续更新版本）**，`engines.dsh` 为 `>=0.4.0-rc.1`；核心补丁当前针对已验证的 DSH `0.4.0-rc.1` 核心 bundle，后续版本核心 bundle 哈希变化时显示「不兼容」并拒绝写入，不损坏安装。
