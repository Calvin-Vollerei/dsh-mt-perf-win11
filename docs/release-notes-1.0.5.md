# dsh-mt-perf-win11 1.0.5

## 本版定位

1.0.5 是面向 DeepSeek Harness（DSH）的 Host + Client 双端性能优化版本，是继公开版 1.0.2 之后的下一个公开发布版（1.0.3 / 1.0.4 是未公开发布的本地迭代标识，未推送 npm 或 GitHub Release）。本版只优化 DSH 自身的运行路径，通过 DSH 插件、服务和客户端扩展点接入，不修改 DSH 内置文件，也不依赖或声明对任何第三方插件或环境配置的优化。

相对公开版 1.0.2，1.0.5 新增了**积压流式帧的分帧有界切片排空**、**严格且无 JSON.parse 的 streamId 提取**、**按真实 UTF-8 字节计量的队列上限**、**空闲即停的帧间隔监视器**与**低频 DOM 体积采样**，并补齐对应回归测试。

## 相对 1.0.2 的改动

### Client 侧：交互优先自适应流调度增强

- **分帧有界切片排空**：当待交付的 `session/follow` 可暂存暂态帧达到阈值（`sliceThresholdFrames` 默认 48 帧，或 `sliceThresholdBytes` 默认 65536 字节）时，不再在一次同步 burst 中排空，而是按 rAF 对齐的切片排空：每片最多 `sliceMaxFrames`（默认 24）帧、最少 `sliceMinFrames`（默认 4）帧、同步预算 `sliceBudgetMs`（默认 6ms），到预算即让出到下一帧继续；队列仍是唯一数据来源，切片期间遇到 barrier 仍会先按原顺序同步冲刷该流已暂存的帧，保证顺序安全。
- **队列上限在切片期间仍然生效**：切片排空挂起时，超过 `maxFrames`/`maxBytes` 的硬上限路径仍在当前任务内按 FIFO 同步冲刷旧帧，避免同任务洪峰无限堆积；最大切片帧数计入状态统计。
- **准确的 UTF-8 字节计量**：`maxBytes`/`sliceThresholdBytes` 不再按 UTF-16 `string.length` 估算，优先用 `TextEncoder` 计算真实 UTF-8 字节，无编码器时按每码元 3 字节上界保守估算；中文/表情符号帧不再被低估 2–3 倍导致内存上限被悄悄放宽。
- **严格的 streamId 提取**：只信任 DSH mux 正常序列化顺序的 `{"type":"item|end|error","streamId":"..."` 顶层前缀，且要求 `streamId` 以 `,` 或 `}` 结束、长度 1–128；其它任何形式（键顺序变化、嵌套在 payload 中的 streamId、未知类型、畸形文本、多 MB 的 snapshot 等）一律返回 `null` 走整队 barrier，从根上避免在超大非 chunk 帧上做全串扫描或 `JSON.parse`。
- **帧间隔监视器按需运行**：只在仍有待交付暂存帧时运行 rAF 监视器，队列排空即停；用户保持活跃但队列为空时不再维持一个 60fps 的监视循环。
- **DOM 体积采样降频**：体积采样间隔由 `sizeSampleMs` 控制（默认 15000ms，最小 1000ms），替代此前约 1.6 秒一次的采样，避免长历史会话持续触发布局读取。

### 保留自 1.0.2 的全部能力

- Host `readEvent` 窗口化快速路径：只深拷贝目标事件及 `before/after` 上下文窗口，结果结构与官方实现一致，异常、冷会话与持久化会话回退原实现。
- 后台预热 worker 池：拓扑感知并发上限、懒创建、排队、超时、空闲回收、错误处理；后台执行 `scan-sessions` / `warm-file` / `bench`。
- 交互优先自适应流调度基础策略：只暂存 `session/follow` 上合法的 `assistant-stream/chunk` 瞬态帧；控制帧、结算帧、错误帧、其它流与未知帧即时或整队冲刷；barrier 按逻辑流隔离；原始 JSON 文本、顺序与协议字段不变。
- 页面隐藏暂停挂起 rAF；回到前台一次性恢复。
- 诊断分层：轻量诊断只启用计数与 PerformanceObserver；重型深探针需独立显式开关，默认关闭。
- 长列表布局抖动修复：移除实验性的 `content-visibility:auto` 方案与预取观察器，旧配置 `lazyList:true` 也强制关闭。
- 许可证：`LicenseRef-MITNC-1.0`；npm 上已发布的 1.0.0 保持其原始 MIT 声明不变。

## 验证

- `node scripts/check.mjs`：全部 JS/MJS 文件语法检查通过。
- `node --test test/`：**49 项通过、0 失败、0 跳过**（公开版 1.0.2 为 38 项，本版新增 11 项切片排空/字节计量/streamId 解析回归测试）。
- 新增覆盖：大积压切片排空无丢失无乱序；切片期间队列硬上限；切片期间 barrier 同步冲刷；队列排空即停监视 rAF；DOM 体积采样节流到 `sizeSampleMs`；合法前缀 barrier 仍按 streamId 路由；重排键与嵌套 streamId 不能绕过暂存队列；中文/表情帧按真实 UTF-8 字节计量；切片期间字节硬上限与 FIFO。
- 以上为合成数据与单元/集成级验证；不宣称特定端到端延迟下降百分比或提速倍数。

## 升级与回滚

- 升级：安装 `dsh-mt-perf-win11@1.0.5` 后重新加载插件即可，无需重启 DSH。
- 回滚：在 DSH 设置页关闭对应开关，或停用/移除本插件；停用后恢复所有被包装的 DSH 方法。
- 兼容：DSH `>= 0.4.0-alpha.1`；`engines` 以 `package.json` 为准。
