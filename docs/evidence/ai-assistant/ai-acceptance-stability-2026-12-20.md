# 旧 AI 抽屉验收稳定性记录

日期：2026-12-20

## 修复

- `ai:chat` 不再无限等待 Windows `tasklist`。进程枚举超过 1.5 秒时使用空列表继续请求，避免阻塞 AI 首包。
- 项目上下文保存失败时捕获 `store:set` Promise，模拟写盘失败不会产生未捕获的渲染层错误。

## 结果

| 场景 | 结果 |
|---|---|
| 默认截图模式 `npm run ai:acceptance` | 62/62，`rendererErrors=0`，截图正常 |
| 无截图模式第 1 次 | 62/62，`rendererErrors=0` |
| 无截图模式第 2 次 | 62/62，`rendererErrors=0` |
| 无截图模式第 3 次 | 62/62，`rendererErrors=0` |
| `npm run lint` | 通过 |
| 根目录 `npm test` | 通过，桌面 92、共享逻辑 159、同步桥 19，`check:shared` 通过 |

模拟写盘失败和过期确认卡的主进程错误日志属于脚本刻意覆盖的负向路径。它们不会进入 `rendererErrors`，也不会使验收失败。
