# 监测循环任务重复触发回归 · 2026-12-04

## 背景

循环任务改为「完成即续期」后，监测自动完成会让任务保持 `pending` 并推进 `nextDueDate`。
旧逻辑用「待办 + 当日 `notified`」判定僵死态，会把这种正常新周期误判成「被撤销的自动完成」，
在重启时重置当日进度，导致同一天重复触发自动完成与通知。

修复：`isProgressStale(progress, status, cycleAdvanced)` 增加 `cycleAdvanced`，由
`monitor-service` 在 `bootstrap` 中按「循环任务 + 待办」置位，跳过重置。

## 脚本

`v1.0.0/scripts/monitor-recurring.cjs`（Electron 主进程运行，非渲染层桩）：

- 隔离 `userData`（临时目录），真实 `monitor-service` + 真实 `tasklist` 采样（`explorer.exe`，阈值 1 分钟）；
- `monitor:completed` 回执使用渲染层同款 `toggleTodoStatus`（直接打包 `packages/shared-logic/src/todo-utils.ts`）；
- 场景 2 通过删除 `require.cache` 重新加载模块来模拟重启（registry / progressStore / lastRunning 全部重建）；
- 60 秒 watchdog，避免挂死无输出。

运行：

```powershell
cd D:\todo\HengSch\v1.0.0
npm run monitor:recurring
```

## 结果

10/10 通过（`2026-12-04-monitor-recurring.json`）：

1. 循环任务自动完成后保持 `pending`
2. 循环任务自动完成推进下一周期
3. 循环任务当日进度 `notified = true`
4. 一次性任务自动完成变为 `completed`（监测服务不直接改状态，事件由渲染层回执落盘）
5. 每个任务只发一次 `monitor:completed`
6. 重启后循环任务进度保留（未被重置）
7. 重启后循环任务不会退回 `completed`
8. 重启后不重复发 `monitor:completed`
9. 重启后不二次推进周期
10. 一次性任务撤销后的僵死态仍重置进度

## 反向对照

临时把 `monitor-service.ts` 的 `cycleAdvanced` 改成恒为 `false` 后重跑，
脚本在第 6 项 `restart keeps recurring progress` 失败并退出码 1，
确认该回归确实覆盖修复点，而不是恒真断言。恢复后重跑 10/10。
两次运行的 stdout 日志为 gitignored 的 `monitor-recurring.log` / `monitor-recurring-negative.log`，仅作本地过程记录，不随仓库提交。

## 边界

- 模块重载模拟重启，不等于真实进程重启（未覆盖 `powerMonitor`、开机自启、系统时区/跨天切换）；
- 脚本在 `monitor:completed` 回执里直接写 `electron-store`，没有走 IPC → 渲染层 → 主进程落盘的完整链路；
- 采样对象是 `explorer.exe`，不代表真实业务进程；阈值压到 1 分钟便于快速回归；
- 未在真机 / 生产同步环境复验。

## 过程记录

上一版脚本首次运行无输出挂起，原因有四，均已修复：

- 脚本从未调用 `configureMonitor`，`registry` 为空，`tick()` 直接返回；
- `now` 是数字却调用了 `getFullYear()`；
- `packages/` 相对路径多算了一层，且 esbuild 构建异常没有被 promise 捕获；
- 重载模块会重复注册 `ipcMain.handle('ask:answer')`，需先 `removeHandler`。
