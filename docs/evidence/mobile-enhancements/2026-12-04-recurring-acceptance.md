# 循环续期复验 · 2026-12-04

## 结论

循环任务「完成即续期」已在 Android 模拟器通过：

- **3.02**：完成一次循环任务后，任务仍为 PENDING，提醒排程保持 27 条（未撤销），说明已按新周期重排。
- **9.03**：详情页仍显示 `○ PENDING`，没有变成已完成；完成动作只推进周期。

## 构建

- APK：`v1.1.0-an/android/app/build/outputs/apk/release/app-release.apk`
- 大小：61,339,821 bytes
- SHA-256：`58710ef82fa915d896d1d1363f613b9c946d6ca1f2c62f7d417683dee4bd00b0`
- 架构：`arm64-v8a`、`armeabi-v7a`、`x86`、`x86_64`
- 版本：`versionCode 1` / `versionName 1.1.0`
- 签名：Android Debug（沿用项目现有 release 配置）
- 构建命令：`gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64 -x lint -x lintVitalRelease`
- 构建结果：`BUILD SUCCESSFUL in 5m 7s`（391 tasks，30 executed）

## 复验步骤

1. 覆盖安装新 APK；`lastUpdateTime` 更新为 2026-12-04 12:19:18。
2. 新建循环任务 `RecurringReminder1204`：类型“循环”、周期“每天”、提醒“5 分钟后”，表单显示“将在 12-04 12:28 提醒”。
3. 打开 `ALR`：已排 **27** 条。
4. 左滑该任务点“完成”。
5. 再次打开 `ALR`：已排仍为 **27** 条，提醒未被撤销。
6. 打开详情：状态为 `○ PENDING`，类型“循环待办事项”，周期“每天”。

## 证据

- 完成前提醒面板：[`19-alr.png`](2026-12-04-recurring/19-alr.png)
- 左滑动作条：[`21-swiped.png`](2026-12-04-recurring/21-swiped.png)
- 完成后提醒面板：[`24-alr-after.png`](2026-12-04-recurring/24-alr-after.png)
- 完成后详情：[`28-detail.png`](2026-12-04-recurring/28-detail.png)
- UI 树：`2026-12-04-recurring/*.xml`

## 边界

- 本次只在 Pixel 6 / API 34 模拟器复验，不代表目标真机通过。
- 未验证厂商省电策略、锁屏、整机重启后的实际投递时间。
- 未连接真实桌面/Web 与生产同步；模拟器内仍为旧测试数据。
- ~~未清理模拟器里的历史测试待办（`RecurringTest1204`、`RecurringReminder1204` 等）~~ —— 2026-12-04 已通过应用内删除流程清理，见下节。
- 本次 APK 构建于监测防重复修复之前；该修复只影响桌面端监测自动完成循环任务的当天去重，需下次桌面构建与监测复测覆盖。

## 后续改动：清理两条验收待办（2026-12-04）

在 `HengSch_QA_API34` 模拟器上启动应用，用应用自身的「详情 → 删除 → 二次确认」流程删除：

- `RecurringTest1204`（id `1796358067694`）
- `RecurringReminder1204`（id `1796358238126`）

清理前后（`RKStorage` 中的 AsyncStorage 快照）：

| 指标 | 清理前 | 清理后 |
|---|---|---|
| 记录总数（含墓碑） | 45 | 45 |
| 活跃待办 | 36 | 34 |
| 待办中 pending | 32 | 30 |
| 活跃且带 `remindAt` | 26 | 24 |

两条记录均为 `deleted: true` 墓碑（保留给 LWW 合并），而非物理删除；对应 `remindAt` 已不再出现在系统闹钟（`dumpsys alarm` 按原时间戳查询为 0 条），通知预排中也不再包含这两个 todoId。小组件摘要 `pendingCount` 由 32 更新为 30。

边界：清理的是**本地模拟器数据**。测试同步桥（`http://10.0.2.2:18642`）当时未运行，因此未向桥推送墓碑；下次连接该桥同步时，墓碑会按 LWW 正常传播。清理前的完整应用数据备份在 `D:\todo\.hengsch-backups\emulator-qa-20261204\app-data.tar`（仓库外）。
