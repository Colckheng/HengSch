/* 监测自动完成循环任务后的去重回归（隔离 userData + 真实 monitor-service + 真实 tasklist）：
   1) 当天达标自动完成 → 循环任务回到待办并推进下一周期
   2) 模拟重启（重新加载模块）→ 不应把“循环已续期”当成“被撤销的自动完成”而重置进度，
      也不能重复发出 monitor:completed
   3) 非循环任务被撤销回待办后的僵死态仍应重置进度
   脚本用与渲染层相同的 toggleTodoStatus 回执 monitor:completed，覆盖真实链路语义。 */
const { app, ipcMain, Notification } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Store = require('electron-store');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hengsch-monitor-recurring-'));
const bundle = path.resolve(__dirname, '../dist/main/monitor-recurring.cjs');
const todoUtilsBundle = path.resolve(__dirname, '../dist/main/monitor-recurring-todo-utils.cjs');
const evidenceDir = path.resolve(__dirname, '../../docs/evidence/mobile-enhancements');
const evidenceFile = path.join(evidenceDir, '2026-12-04-monitor-recurring.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
const events = [];
let service;
let store;
let todoUtils;

app.setPath('userData', directory);
app.on('window-all-closed', () => {});
process.env.HENG_SCH_BUILT = '1';
try {
  Notification.prototype.show = () => {};
} catch {
  // 通知桩失败不影响断言（通知构造失败已被服务吞掉）
}

// 兜底：任何环节卡住都在 60s 内退出，避免像上一版那样无输出挂死
const watchdog = setTimeout(() => {
  console.error(JSON.stringify({ error: 'watchdog timeout', checks, events }));
  app.exit(2);
}, 60_000);

const now = Date.now();
const pad2 = (n) => String(n).padStart(2, '0');
const today = new Date(now);
const day = [today.getFullYear(), pad2(today.getMonth() + 1), pad2(today.getDate())].join('-');
const thresholdMinutes = 1;
const thresholdMs = thresholdMinutes * 60_000;

const todo = (id, type, extra = {}) => ({
  id,
  title: '监测回归 ' + id,
  type,
  ...(type === 'recurring' ? { cycleType: 'daily', nextDueDate: now + 86_400_000 } : {}),
  status: 'pending',
  createdAt: now,
  updatedAt: now,
  order: 0,
  monitor: { exeName: 'explorer.exe', thresholdMinutes, auto: true, askOnExit: false },
  ...extra
});

const entry = (todoId) => ({
  todoId,
  title: '监测回归 ' + todoId,
  exeName: 'explorer.exe',
  thresholdMinutes,
  auto: true,
  askOnExit: false
});

/** 已越过阈值、尚未通知：tick 的记账会立刻触发达标 */
const atThreshold = () => ({ ms: thresholdMs, checkpointAt: Date.now() - 1_000, notified: false });

/** 渲染层回执：App.tsx onCompleted → completeByMonitor → toggleTodoStatus */
function sink(channel, payload) {
  events.push({ channel, todoId: payload?.todoId ?? null });
  if (channel !== 'monitor:completed') return;
  // 每次读写都取新实例：electron-store 在内存缓存整份数据，跨实例会读到旧快照
  const live = openStore();
  const todos = live.get('todos') ?? [];
  const target = todos.find((t) => t.id === payload.todoId && !t.deleted);
  if (!target || target.status !== 'pending') return;
  const next = todoUtils.toggleTodoStatus(target, Date.now());
  live.set('todos', todos.map((t) => (t.id === target.id ? { ...next, updatedAt: Date.now() } : t)));
}

function openStore(name = 'monitor-recurring') {
  return new Store({ cwd: directory, name });
}

function readTodos() {
  return openStore().get('todos') ?? [];
}

function findTodo(id) {
  return readTodos().find((t) => t.id === id);
}

function progress(id) {
  return openStore().get('monitorProgress')?.[`${id}:${day}`];
}

function check(name, value, detail) {
  assert.ok(value, name + (detail !== undefined ? ` → ${JSON.stringify(detail)}` : ''));
  checks.push(name);
}

/** 重新加载模块 = 进程内模拟重启（registry/progressStore/lastRunning 全部重建） */
function freshService() {
  if (service) service.stopMonitorService();
  delete require.cache[require.resolve(bundle)];
  // 重新加载会再次执行模块顶层的 ipcMain.handle，先摘掉旧 handler
  ipcMain.removeHandler('ask:answer');
  service = require(bundle);
}

async function waitForCompletion(ids, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await wait(100);
    if (ids.every((id) => progress(id)?.notified)) return;
  }
  throw new Error('threshold not reached for ' + ids.join(', '));
}

async function run() {
  // ---- 场景 1：当天达标，自动完成 ----
  store = openStore();
  store.set({
    todos: [todo('recurring', 'recurring'), todo('once', 'once')],
    groups: [],
    monitorProgress: {
      [`recurring:${day}`]: atThreshold(),
      [`once:${day}`]: atThreshold()
    }
  });

  service = require(bundle);
  service.initMonitorService(store, sink);
  service.configureMonitor([entry('recurring'), entry('once')]);
  await waitForCompletion(['recurring', 'once']);
  await wait(600);

  const recurringAfter = findTodo('recurring');
  const onceAfter = findTodo('once');
  check('recurring auto-complete keeps pending', recurringAfter?.status === 'pending', recurringAfter?.status);
  check(
    'recurring auto-complete advances next cycle',
    recurringAfter?.nextDueDate > now + 86_400_000,
    recurringAfter?.nextDueDate
  );
  check('recurring progress notified', progress('recurring')?.notified === true, progress('recurring'));
  check('once auto-complete becomes completed', onceAfter?.status === 'completed', onceAfter?.status);
  const firstRound = events.filter((e) => e.channel === 'monitor:completed');
  check('one completion event per task', firstRound.length === 2, firstRound);

  // ---- 场景 2：重启后不得重复完成 / 重置进度 ----
  const eventsBeforeRestart = events.length;
  freshService();
  service.initMonitorService(openStore(), sink);
  service.configureMonitor([entry('recurring'), entry('once')]);
  await service.runMonitorTickForTest();
  await wait(600);

  const restarted = progress('recurring');
  check('restart keeps recurring progress', restarted?.notified === true && restarted?.ms >= thresholdMs, restarted);
  check('restart does not revert recurring to completed', findTodo('recurring')?.status === 'pending');
  check(
    'restart does not re-emit completion',
    events.slice(eventsBeforeRestart).every((e) => e.channel !== 'monitor:completed'),
    events.slice(eventsBeforeRestart)
  );
  check(
    'restart does not advance cycle twice',
    findTodo('recurring')?.nextDueDate === recurringAfter?.nextDueDate,
    findTodo('recurring')?.nextDueDate
  );

  // ---- 场景 3：非循环任务撤销后仍是僵死态 → 重置进度 ----
  service.stopMonitorService();
  store = openStore();
  store.set({
    todos: readTodos().map((t) => (t.id === 'once' ? { ...t, status: 'pending', completedAt: undefined } : t)),
    monitorProgress: { [`once:${day}`]: { ms: thresholdMs, checkpointAt: Date.now(), notified: true } }
  });
  freshService();
  service.initMonitorService(store, sink);
  service.configureMonitor([entry('once')]);
  await wait(800);
  await service.runMonitorTickForTest();
  await wait(300);
  const onceReset = progress('once');
  check('reverted one-off resets progress', onceReset?.notified === false, onceReset);

  service.stopMonitorService();
}

app
  .whenReady()
  .then(async () => {
    buildSync({
      entryPoints: [path.resolve(__dirname, '../src/main/monitor-service.ts')],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['electron']
    });
    // 渲染层回执复用同一份 shared-logic 源码，避免脚本自己复刻语义
    buildSync({
      entryPoints: [path.resolve(__dirname, '../../packages/shared-logic/src/todo-utils.ts')],
      outfile: todoUtilsBundle,
      bundle: true,
      platform: 'node',
      format: 'cjs'
    });
    todoUtils = require(todoUtilsBundle);
    await run();
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(
      evidenceFile,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          passed: checks.length,
          total: checks.length,
          checks,
          events,
          scope:
            'Isolated userData; real monitor-service + shared-logic toggleTodoStatus; explorer.exe threshold 1min; module reload simulates restart.'
        },
        null,
        2
      )
    );
    console.log(JSON.stringify({ passed: checks.length, total: checks.length, events: events.length }));
    clearTimeout(watchdog);
    cleanup();
    app.exit(0);
  })
  .catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    console.error(JSON.stringify({ checks, events }, null, 2));
    clearTimeout(watchdog);
    try {
      service?.stopMonitorService();
    } catch {
      // 已退出
    }
    cleanup();
    app.exit(1);
  });

function cleanup() {
  for (const file of [bundle, todoUtilsBundle]) {
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // 清理失败不影响结果
    }
  }
  try {
    fs.rmSync(directory, { recursive: true, force: true });
  } catch {
    // 临时目录被占用时留给系统清理
  }
}
