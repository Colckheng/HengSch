# HengSch Todo — Web 端（v1.1.0-web）

浏览器版待办应用：Swiss Precision UI + PWA 离线 + HTTP 云同步 + 移动端适配。部署到你自己的服务器见 [../docs/deployment.md](../docs/deployment.md)。

## 功能

- Projects 栏目支持项目卡片、里程碑、日志与独立项目同步。AI 面板提供待确认变更，关闭面板时放弃当前会话，再次打开从空白会话开始。
- 切换栏目、插入条目、调整进度和收放面板沿用 Swiss Precision 短过渡。触屏操作按钮常显，系统开启减少动效时无需等待面板动画。
- 详情和表单只滚动正文，操作按钮留在弹窗内。手填进度时按 Enter 提交、Esc 撤回本次输入，可随时恢复按里程碑计算。
- AI 确认卡逐条列出项目名称和变更内容。展示前在内存中校验整批动作，确认时按当前状态再次校验，取消不会写入数据。

- 待办：一次性 / 循环（每天 / 每周 / 每月 / 自定义）；循环任务点「完成」即推进下一周期并保持待办（提前完成也跨一轮），一次性任务在待办 / 已完成间切换；详情（含编辑 / 删除按钮）、拖拽排序
- 分组：建 / 改 / 删 / 颜色、筛选、默认「未分类」
- PWA：离线可用、安装到主屏（`display: standalone`）、Service Worker `autoUpdate`
- 云同步：HTTP 桥（etag 乐观锁 + LWW 合并），设置弹窗可**启用 / 停用**，详见 [../docs/sync.md](../docs/sync.md)
- 响应式：≤640px 适配手机（里程表缩小、页脚精简、操作按钮常显）、≤380px 小屏进一步收缩；iOS 安全区 + 16px 输入框（防自动缩放）、`100dvh`
- 触屏交互：长按 300ms 拖拽排序（黑线指示落点、拖后抑制误触点击、移动超 10px 取消长按）；`pointer: coarse` 禁文本选择

## 快速开始

依赖在 monorepo 根目录统一安装（本端是 workspace）：

```bash
# 仓库根目录
npm install

cd v1.1.0-web
npm run dev          # http://localhost:5174
```

shared 包经 vite alias **直接引用源码**（`../packages/*/src/index.ts`），无需先构建共享包。

## 构建与门禁

```bash
npx tsc --noEmit     # 类型门禁（strict + noUnusedLocals/noUnusedParameters）
npm run build        # tsc && vite build；workbox 生成 sw.js 预缓存
npm run preview      # 本地预览构建产物
```

生产产物在 `dist/`。部署到云端（nginx）见 [../docs/deployment.md](../docs/deployment.md)。

另可在本目录执行 `node scripts/check-projects.cjs`，使用已构建的 `dist/`、独立浏览器上下文、回环同步桥和模拟模型。脚本需要本机 Node 能解析 `playwright`（可通过 `NODE_PATH` 指定模块目录）。默认启动 Playwright 的 Chromium，也可用 `CHROME` 指定本机浏览器路径。检查不使用个人浏览器配置、生产服务器或真实密钥。

浏览器检查覆盖 320 至 1280px 的 9 个宽度、减少动效、触屏与键盘焦点、短屏表单、进度跨三位数、同步冲突重试及 AI 提案的确认、取消和错误处理。详见[项目进度验收记录](../docs/plans/2026-12-04-project-progress-ai.md#本地复验结果)。

## 同步配置

页脚同步芯片 →「同步设置」：

1. 勾选「启用云同步」
2. 服务器地址：`http://<SERVER_IP>:8642`（桥根地址，无路径）
3. token：服务器 `services/sync-bridge/.env` 中的 `SYNC_TOKEN`
4. 「测试连接」（/health + /sync 鉴权）→「保存」→ 立即触发一轮，之后页脚显示 `SYNCED hh:mm`

行为细节（实现于 `src/context/SyncContext.tsx`）：

- 首拍 5s（等数据 Context 初始化），周期 60s；离线指数退避 `5s×2^n` 上限 60s
- 标签页重新可见（`visibilitychange`）/ 网络恢复（`online`）立即同步；`runningRef` 防并发
- PUT 冲突 409 → 重读重新合并重试（≤3 次）；远端文件损坏 → `REMOTE ERROR` 且不写回
- 取消「启用」保存后周期链停摆，状态 `OFF`
- 配置存 localStorage key `syncConfig`；设备 ID 存 key `deviceId`（uuid）
- fetch 超时 8s（`utils/syncConfig.ts` 的 `fetchWithTimeout`）

## 项目结构

```
src/
├── main.tsx                    # 入口
├── App.tsx                     # Provider 树 + 页脚同步芯片 + 弹窗编排
├── components/                 # TodoCard/List、Add/Edit/Detail、GroupManager、
│                               # SyncSettings、ConfirmDialog、ColorPicker、
│                               # GroupSelect、SwissSelect、Odometer、Icons、ErrorBoundary
├── context/
│   ├── TodoContext.tsx          # 待办状态 + 墓碑 + applySyncedTodos
│   ├── GroupContext.tsx         # 分组状态 + applySyncedGroups
│   └── SyncContext.tsx          # HTTP 同步状态机与调度
├── utils/
│   ├── localStorageAdapter.ts   # IStorage 实现
│   ├── device.ts                # deviceId（localStorage uuid）
│   └── syncConfig.ts            # 配置读写 / testConnection / fetchWithTimeout
├── types/index.ts
└── styles/index.css             # Swiss UI 全量样式 + 响应式 + 触屏规则
```

## 与其它端的差异

| 点 | Web | 桌面 / 手机 |
|---|---|---|
| 同步传输 | HTTP 桥 | 桌面 SFTP；手机 HTTP 桥 |
| 项目进度 | 独立 `/projects` 读写，首拍 6 秒，周期 60 秒，AI 提案经 `/ai/projects` | 项目界面待确认 |
| 拖拽排序 | 自研：鼠标 + 触屏长按 | 桌面 HTML5 DnD；手机列表内按钮/拖拽 |
| 进程监测 | 无（仅类型保留 `monitor` 字段） | 桌面专属 |
| 窗口行为 | 无 | 桌面专属（小窗 / 贴边 / 置顶） |

## 门禁清单（提交前）

1. `npx tsc --noEmit`
2. `npm run build`
3. 根目录 `npm test`（共享逻辑和同步桥单测，Web 浏览器检查单独运行）
