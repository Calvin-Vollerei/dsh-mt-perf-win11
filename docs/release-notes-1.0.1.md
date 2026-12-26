# dsh-mt-perf-win11 1.0.1

## 许可证

本版本起按 **MIT + NO CLAUDE License (MITNC-1.0)** 发布，SPDX：`LicenseRef-MITNC-1.0`。完整条款见仓库根目录 `LICENSE`；`package.json` 的 `license` 字段同步为 `LicenseRef-MITNC-1.0`。已发布的 npm `1.0.0` 保持其原始 MIT 授权。

## 修复

渲染端诊断拆成两层，修复“只想看轻量计数却隐式启用重型深探针”的问题。

- `dsh-mt-perf-win11:diagnostics=1`：只启用轻量计数、PerformanceObserver 与定期报告。
- `dsh-mt-perf-win11:deep-diagnostics=1`：单独的、显式且默认关闭的重型剖析开关。只有该 key 精确等于 `1` 时才调用 `installDeepProbe()`。
- 存储缺失、读取抛错或值不是 `1` 时一律按关闭处理。
- 新增 `test/diagnostics-optin.test.mjs` 5 项回归：无开关关闭、只开轻量诊断不装深探针、严格匹配深探针开关、存储异常 fail-closed、启动函数只有一个受谓词保护的安装点。

## 现场依据

2026-12-25 在约 15.8k–16.6k DOM 的父会话上，V1.0.0 的轻量诊断开关仍然让 `deep.enabled=true`，深探针计数到 `mutations=35110`、`rafCallbacks=72112`、`timers=8481`、`layoutCalls=15555`。诊断开着时累计最大值为：

| 指标 | 数值 |
|---|---:|
| 单次主线程长任务 | 229,079.1 ms |
| LoAF 最长 blocking | 228,951.6 ms |
| 原生交互最长 duration | 260,504 ms |
| 调度器最大帧延迟 | 61,038.1 ms |
| 队列峰值 / 触顶冲刷次数 | 512 帧 / 32 次 |

这些数值包含深探针自身开销，只用于证明当时观测器在运行，不能作为纯生产性能基线。关闭诊断开关并重载后，客户端报告停止上传，渲染进程工作集约从 790 MB 降到 417–465 MB，3 秒 CPU 采样约 8.8% 单核。

## 明确边界

1.0.1 修复的是诊断观测器误加重；它没有改变 DSH 内部 React/样式/布局提交的成本，也没有新增交互调度算法。V1.0.0 在重压事件中仍未能保住交互；传输层只能延后尚未交付的流帧，不能抢占已开始的同步提交。进一步修复需要在深探针关闭时保存完整 Chrome trace，定位提交热点后再考虑 `BoundConversation.publish/flush` 层。

## 验证

- `node scripts/check.mjs`：通过。
- `node --test test/`：38 项通过、0 失败（V1.0.0 为 33 项，新增 5 项诊断隔离回归）。
- 运行时：移除 `dsh-mt-perf-win11:diagnostics` 并重载后，`status.json` 的客户端 `sentAt` 停止推进，`deep.enabled` 最后报告停在旧值，证明诊断未再启动。
