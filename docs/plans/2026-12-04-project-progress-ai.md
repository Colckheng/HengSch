# 项目进度栏目与 AI 接口

> Web 端已实现并通过本地浏览器验收，桌面与手机的具体交互待用户评审 Web 后确定。
> 初版 2026-12-04，动效复核 2026-12-19。

---

## 一、目标

在 HengSch 增加一个顶层「项目」栏目，用来记录多个项目的真实推进状态，并让 AI 能以结构化方式读写：

- 人工视图：项目卡片、进度条、里程碑、日志、状态与截止日期。
- AI 视图：只读快照 + 显式动作（create/update/delete/add milestone/log/progress），AI 不直接写库。
- 同步：项目数据独立于 `sync.json`，不改变现有待办协议。

---

## 二、为什么独立 `projects.json`

现有三端客户端写回 `sync.json` 时只序列化 `{ version, todos, groups, writer }`：

- 桌面 `v1.0.0/src/main/sync-service.ts` 的 `buildFile`
- Web `v1.1.0-web/src/context/SyncContext.tsx` 的 `buildFile`
- 移动 `v1.1.0-an/src/context/SyncContext.tsx` 的 `buildFile`

如果把 `projects` 加进 `sync.json`，任何未升级客户端写一轮都会把项目数据静默抹掉。因此本次采用**独立文件 + 独立端点**：

```
sync.json      ← 待办 / 分组（协议不动）
projects.json  ← 项目 / 里程碑 / 日志（新增）
```

两条链路互不影响，旧客户端完全无感。

---

## 三、数据模型

三个平级集合，各自带 `SyncedMeta`（`updatedAt` / `deviceId` / `deleted`），各自走 LWW：

### Project

| 字段 | 说明 |
|---|---|
| `id` / `name` / `summary` | 标识与展示 |
| `status` | `planned / active / paused / blocked / done / archived` |
| `progress` | 0-100；`progressMode=auto` 时由里程碑推导并回写 |
| `progressMode` | `auto`（按里程碑） / `manual`（手填） |
| `order` / `tags` / `dueAt` | 排序、标签、截止 |
| `ai?` | AI 摘要、下一步、风险、依据日志 id，与人工字段隔离 |

### ProjectMilestone

`projectId` / `title` / `status(todo|doing|done|skipped)` / `order` / `weight` / `dueAt` / `doneAt`

### ProjectLog

`projectId` / `at`（事件时间）/ `text` / `kind(note|decision|blocker|ai)` / `source(user|ai)`

> 里程碑与日志不嵌套进 Project：整条记录 LWW 会让两台设备各改一个里程碑时互相覆盖。平级集合才能逐条合并。

---

## 四、合并语义（`packages/shared-logic/src/project.ts`）

`mergeProjectStates(local, remote, now)`：

1. 三个集合分别 `normalizeSynced` → 逐条 LWW（复用 `mergeCollection`）
2. 过期墓碑清除（30 天，与待办一致）
3. 孤儿里程碑 / 日志直接丢弃（项目没有 `default` 可改绑）
4. `progressMode=auto` 的项目按里程碑权重重算进度
5. 确定性排序：项目 `order→createdAt→id`；里程碑 `projectId→order→createdAt→id`；日志 `at 倒序→id`

权重规则：`done` 满权重，`doing` 半权重，`skipped` 不计入分母。

---

## 五、AI 接口

### 传输层

`POST /ai/projects`，Bearer token 与同步共用；API key 只存在桥的 `.env`，浏览器不接触模型密钥。

请求：

```json
{
  "messages": [{ "role": "user", "content": "把开放图录移动端适配标成完成" }],
  "snapshot": { "projects": [] }
}
```

响应：

```json
{
  "reply": "已准备 2 条变更",
  "actions": [
    { "type": "project.update", "projectId": "p_xxx", "patch": { "status": "done" } },
    { "type": "log.add", "projectId": "p_xxx", "text": "移动端适配完成" }
  ]
}
```

### 动作白名单

`project.create` / `project.update` / `project.delete`

`milestone.add` / `milestone.update` / `milestone.delete`

`log.add`

`progress.set`

### 安全边界

- 模型只能引用快照中出现过的 id，未知 id 由 `applyProjectActions` 直接拒绝。
- 模型不能写 `id` / `createdAt` / `updatedAt` / `deviceId` / `deleted`。
- 动作先返回给前端，用户确认后才调用 `applyProjectActions` 落盘；AI 不直写。
- 未配置 `AI_API_KEY` 时 `/ai/projects` 返回 503，项目栏目手动功能不受影响。
- 每次最多 20 条动作，任一失败整批不落盘。

### 给外部 AI 的最小接入方式

1. `GET /projects` 读取当前快照（Bearer token）。
2. 按上面的动作格式生成变更。
3. 用户确认后用 `PUT /projects?etag=<当前 etag>` 写回完整 `{ version: 1, projects, milestones, logs }`。冲突返回 409，重读合并后重试。

桌面端若复用，可直接把 `applyProjectActions` 接到现有 AI 提案卡流程，无需另造写入路径。

---

## 六、Web 端实现

| 文件 | 作用 |
|---|---|
| `v1.1.0-web/src/context/ProjectContext.tsx` | 项目 CRUD、里程碑、日志、AI 动作应用、本地持久化 |
| `v1.1.0-web/src/context/ProjectSyncContext.tsx` | `/projects` etag 同步、`/ai/projects` 调用 |
| `v1.1.0-web/src/components/ProjectBoard.tsx` | 项目卡片、进度条、归档分区 |
| `v1.1.0-web/src/components/ProjectFormModal.tsx` | 新建 / 编辑 |
| `v1.1.0-web/src/components/ProjectDetailModal.tsx` | 里程碑、日志、状态与手改进度 |
| `v1.1.0-web/src/components/ProjectAiPanel.tsx` | AI 对话与变更确认 |
| `v1.1.0-web/src/App.tsx` | `Tasks / Projects` 顶层栏目切换 |

---

## 七、验收记录

| 项 | 结果 |
|---|---|
| `packages/shared-logic` 单测 | 159 项通过（新增 15 项项目测试） |
| `services/sync-bridge` 单测 | 16 项通过（新增 `/projects` 与 `/ai/projects`） |
| Web 类型检查 | `npx tsc --noEmit` 通过 |
| Web 生产构建 | `npm run build` 通过 |
| 移动端共享副本 | `sync-shared` + `check:shared` 通过 |
| 移动端类型检查 | `npx tsc --noEmit` 通过 |
| 浏览器实测 | 栏目切换、创建项目、里程碑 0→50%、刷新持久化、390px / 1280px 布局、AI 面板空态均通过 |

---

## 八、未完成 / 后续

- 桌面端与移动端尚未渲染项目栏目；共享类型、合并逻辑与 AI 动作契约已就绪。
- 桌面端尚未接入 `/ai/projects` 提案卡；当前只有 Web 有项目 AI 面板。
- 真实模型调用未在本地验收（需要 `.env` 配置 `AI_API_KEY`）。
- 同步桥需要重新部署才能启用 `/projects` 与 `/ai/projects`。
- 项目日志无自动清理上限，长期使用需评估 localStorage 配额与归档策略。

## 九、2026-12-19 Web 动效复核

用户先看 Web 本地验收结果，再确定桌面和手机的具体交互。本轮沿用纸底、墨色、信号红、发丝线、直角和里程表数字，仅使用隔离数据和模拟模型。生产部署、真实模型调用和跨端界面均留待后续确认。

审查发现栏目与 AI 面板开关缺少过渡，进度条逐帧调整宽度，手机上操作按钮的常显样式被更高优先级规则覆盖。进度框只获得焦点就可能导致自动计算失效。同步与提案验收须涵盖首次建档冲突、无密钥、非法动作以及关闭面板后延迟返回的回复。

12 月 4 日 Web 构建产物在隔离 Chrome 中复现了三个问题。390px 触屏的卡片操作透明度为 0，进度输入框聚焦后未修改即失焦会切到手动模式，1280px 从 Projects 切回 Tasks 时 AI 面板仍然可见。首轮改动后的 `npm run build:web` 通过，三个场景的复测结果分别为透明度 1、保留自动模式、自动收起面板。初测另发现隐藏侧栏使页面宽度增加 8px，关闭面板后键盘焦点落到页面根部，随后改为固定定位并在布局更新后恢复焦点。

项目同步建档和后续写入共用最多三次读、合并和写回。切换配置时旧请求的结果不再覆盖本地数据。桥端整批检查动作结构与快照引用，超量或含非法动作时拒绝整批。隔离桥测试 `npm run test:bridge` 通过 19 项。

第二轮检查覆盖 320、360、375、390、640、641、768、1024、1280px。面板隐藏时页面宽度与视口一致，Esc 后焦点回到项目 AI 按钮。栏目整体仅入场一次，新建项目、里程碑和日志仅为新增条目播放动效。详情百分比复用原里程表，卡片进度条以左侧为原点缩放。自动进度统一在状态更新时折算，便于核对界面、离线缓存和 AI 快照。

减少动效时，侧栏子元素立即可聚焦。取消或确认提案后仍可按 Esc 退出。详情转编辑再按 Esc 返回原卡片。1280×800 四张示例卡片下，末组和列表新建按钮间距从 32px 调至 16px，避免按钮下沿被固定页脚遮挡。

精修时再现窄屏详情从 99% 变为 100% 后控件下移 30px，长内容打开时跳过标题，短屏空表单提交时错误提示离屏。详情为三位数字留出空间，打开时焦点停在关闭按钮，正文独立滚动，表单校验回到名称栏。新建后焦点定位到原生卡片按钮。列表一次汇总各项目的里程碑，避免逐卡重复遍历。AI 确认卡按动作呈现目标、具体字段和删除影响，长提案从回复开头阅读。展示前用共享逻辑在内存中校验，确认时仍以最新数据为准。

第一次精修回归通过 9 档布局、长内容、短屏表单和 99% → 100% 场景。逐区点按补测发现红色进度层拦截卡片点击，320px 时切到手动进度令控件区增高 43px。进度条改为透传点击，缩短自动计算按钮文案并调整列间距。详情摘要独占一行宽度，减少窄屏孤字换行。

### 本地复验结果

| 检查 | 2026-12-19 结果 |
|---|---|
| 根目录 `npm test` | 桌面 92、共享逻辑 159、同步桥 19，共 270 项通过。末尾 `check:shared` 副本一致 |
| Web 生产构建与类型 | `npm run build:web` 通过。Web 和 Android 各自的 `tsconfig.json` 使用对应 TypeScript 执行 `--noEmit` 通过 |
| 构建后从根目录运行 `node v1.1.0-web/scripts/check-projects.cjs` | 9 档宽度通过。另测 320×480 长内容、空表单及 390×650 进度跨三位数。卡片进度条可点开详情，320px 自动和手动两种状态的控件区高度均为 84px |
| 同步与提案 | 回环同步桥使用临时文件，首次 409 后合并重试得到 200。验证刷新、聚焦、取消与确认、含 8 类动作的长提案、异常字段、整批拒绝和中途关闭。预期的 502 为非法引用测试 |
| 抽屉连续开关抽测 | 隔离 Chrome 中分别使用 1280px 的 4 张和 120 张卡片、390px 的 4 张卡片。每组正常开关 6 轮，再按 43ms 间隔中断 5 轮。逐帧抽查首卡位置变化与页面横向溢出均为 0px，未观察到 50ms 以上主线程长任务。三组最终焦点均返回 AI 按钮 |

验收录屏保存在本地会话的可视化目录，未纳入仓库。宽屏 `Web-Projects-1280.mp4` 为 1280×800、17.64 秒，窄屏 `Web-Projects-390.mp4` 为 390×844、17.04 秒。两份 H.264 文件已整段解码及抽帧检查。演示采用示例项目、模拟同步与模拟 AI，展示里程碑令进度从 50% 变到 67%，确认两条变更后到 100%。项目状态仍由用户独立设置。录屏为 25 帧/秒，仅供查看交互顺序与观感，不能用来判定设备帧率。

本次未使用真实模型、生产数据或手机真机。Web 观感待用户确认，桌面和手机应用的具体交互留待后续讨论。

2026-12-19 按用户要求将项目共享逻辑与移动端共享副本、同步桥、Web 界面与动效、回归检查和相关文档合并为一次本地 Git 提交。排除 `.playwright-cli/` 下的截图与快照。本次不推送远端，不部署生产环境。
