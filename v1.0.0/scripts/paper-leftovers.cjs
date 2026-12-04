const { app, BrowserWindow, ipcMain, screen } = require('electron');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { buildSync } = require('esbuild');
const Store = require('electron-store');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hengsch-paper-leftovers-'));
const bundle = path.resolve(__dirname, '../dist/main', `paper-leftovers-${process.pid}.cjs`);
const taskbook = path.resolve(__dirname, '../../docs/plans/2026-10-15-paper-reminder-rebuild-taskbook.md');
const heading = '### 第七阶段隔离补测';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const runFile = promisify(execFile);
const overlay = () => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('/paper.html'));
const storeName = 'paper-leftovers';
let service;
let store;
let failures = 0;

app.setPath('userData', directory);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('window-all-closed', () => {});
process.env.HENG_SCH_REMINDER_BUILT = '1';

function record(name, status, evidence) {
  const original = fs.readFileSync(taskbook, 'utf8');
  const newline = original.includes('\r\n') ? '\r\n' : '\n';
  const lines = original.split(/\r?\n/);
  const first = lines.indexOf(heading) + 4;
  assert.ok(first >= 4 && lines[first - 1] === '|---|---|---|', 'Taskbook result table not found');
  const row = `| ${name} | ${status} | ${String(evidence).replace(/[\r\n|]+/g, ' ')} |`;
  let index = first;
  while (lines[index]?.startsWith('| ') && !lines[index].startsWith(`| ${name} | `)) index++;
  lines.splice(index, lines[index]?.startsWith(`| ${name} | `) ? 1 : 0, row);
  fs.writeFileSync(taskbook, lines.join(newline));
  console.log(row);
}

async function test(name, run) {
  try {
    record(name, '通过', await run());
  } catch (error) {
    const message = error.message || String(error);
    // 非活动交互桌面（锁屏/断开的远程会话）不允许 SetCursorPos，这不是产品缺陷。
    if (/cursor is unavailable|Could not position cursor/i.test(message)) {
      record(name, '跳过', '当前自动化会话无法操作鼠标指针（非活动交互桌面），需在用户桌面重跑。');
    } else {
      failures++;
      record(name, '失败', message);
    }
  } finally {
    service.stopReminderService();
  }
}

async function until(probe) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const result = await probe();
    if (result) return result;
    await wait(40);
  }
  throw new Error('等待应用进入预期状态超时');
}

function start(todos) {
  store = new Store({ cwd: directory, name: storeName });
  store.set({ todos, groups: [], openPaperReminders: [], reminderSettings: { catchupAllMissed: false } });
  service.initReminderService(store, () => {});
}

function todo(id, remindAt) {
  return { id, title: '隔离纸片 ' + id, description: '桌面提醒验证', status: 'pending',
    type: 'once', createdAt: Date.now(), updatedAt: Date.now(), remindAt };
}

const papersVisible = async () => {
  const win = overlay();
  return win?.isVisible() && await win.webContents.executeJavaScript("!!document.querySelector('.paper-object')");
};

async function nativeClick(dipPoint, target, otherTestWindow) {
  const point = screen.dipToScreenPoint(dipPoint);
  const hwnd = target.getNativeWindowHandle().readUInt32LE();
  const otherHwnd = otherTestWindow.getNativeWindowHandle().readUInt32LE();
  const win32 = `
using System;
using System.Runtime.InteropServices;
public static class PaperPointer {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPhysicalPoint(Point point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint flags);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}`;
  const command = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${win32}
'@
$previousDpi = [PaperPointer]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($previousDpi -eq [IntPtr]::Zero) { throw 'Could not enable per-monitor DPI awareness' }
$saved = New-Object PaperPointer+Point
if (![PaperPointer]::GetCursorPos([ref]$saved)) { throw 'Desktop cursor is unavailable' }
$point = New-Object PaperPointer+Point
$point.X = ${point.x}
$point.Y = ${point.y}
try {
  if (![PaperPointer]::SetCursorPos($point.X, $point.Y)) { throw 'Could not position cursor' }
  Start-Sleep -Milliseconds 300
  $hit = [PaperPointer]::GetAncestor([PaperPointer]::WindowFromPhysicalPoint($point), 2).ToInt64()
  if ($hit -ne ${hwnd} -and $hit -ne ${otherHwnd}) { throw "Hit window $hit outside test windows ${hwnd} and ${otherHwnd}" }
  $current = New-Object PaperPointer+Point
  if (![PaperPointer]::GetCursorPos([ref]$current) -or $current.X -ne $point.X -or $current.Y -ne $point.Y) { throw 'Cursor moved before click' }
  [PaperPointer]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 70
  [PaperPointer]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 130
} finally {
  [void][PaperPointer]::SetCursorPos($saved.X, $saved.Y)
  [void][PaperPointer]::SetThreadDpiAwarenessContext($previousDpi)
}`;
  const encoded = Buffer.from(command, 'utf16le').toString('base64');
  try {
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, timeout: 10000 });
  } catch (error) {
    const message = error.stderr?.match(/<S S="Error">([^<]+)/)?.[1];
    throw new Error(message?.replace(/_x000[DA]_/g, ' ').trim() || error.message.split('-EncodedCommand')[0]);
  }
}

async function clickThrough() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const fixture = new BrowserWindow({ ...display.workArea, frame: false, show: false });
  fixture.setAlwaysOnTop(true, 'floating');
  let hitRegions = [];
  const captureRegions = (_event, regions) => { hitRegions = regions; };
  ipcMain.on('reminder-paper:regions', captureRegions);
  try {
    await fixture.loadURL('data:text/html,' + encodeURIComponent('<body style="height:95vh"><script>window.clicks=0;document.addEventListener("click",event=>{if(event.isTrusted)window.clicks++})</script></body>'));
    fixture.show();
    start([todo('鼠标', Date.now() - 10)]);
    await until(papersVisible);
    const win = overlay();
    assert.ok(win.isAlwaysOnTop());
    const bounds = win.getContentBounds();
    const scale = await win.webContents.executeJavaScript('devicePixelRatio');
    assert.equal(scale, display.scaleFactor, '叠层缩放与测试显示器缩放不一致');
    await until(() => hitRegions.length > 0);
    const rect = await win.webContents.executeJavaScript("document.querySelector('.paper-object').getBoundingClientRect().toJSON()");
    assert.ok(rect.left > 32 || rect.top > 32, 'No safe blank click point');
    await nativeClick({ x: bounds.x + 30, y: bounds.y + 30 }, fixture, win);
    assert.equal(await fixture.webContents.executeJavaScript('window.clicks'), 1, '叠层空白处点击未到达下层窗口');
    record('单屏空白处鼠标穿透', '通过', `Windows ${scale * 100}% 缩放。叠层空白处的原生点击到达下层独立测试窗口，原生点击计数由 0 变为 1。`);
    fixture.setAlwaysOnTop(false);
    await win.webContents.executeJavaScript(`(() => {
      window.testPaperPointerDown = false;
      document.addEventListener('pointerdown', event => {
        window.testPaperPointerDown ||= event.isTrusted && !!event.target.closest('.paper-object');
      }, true);
    })()`);
    const currentRect = await win.webContents.executeJavaScript("document.querySelector('.paper-object').getBoundingClientRect().toJSON()");
    const point = { x: Math.round(bounds.x + currentRect.x + currentRect.width / 2), y: Math.round(bounds.y + currentRect.y + currentRect.height / 2) };
    await nativeClick(point, win, fixture);
    assert.equal(await fixture.webContents.executeJavaScript('window.clicks'), 1, '纸片点击穿透到下层窗口');
    assert.equal(await win.webContents.executeJavaScript('window.testPaperPointerDown'), true, '纸片未收到原生按下事件');
    await until(() => win.webContents.executeJavaScript("!!document.querySelector('.paper-detail')"));
    return `Windows ${scale * 100}% 缩放。纸片中心收到原生按下事件并打开详情，下层原生点击计数保持 1。`;
  } finally {
    ipcMain.removeListener('reminder-paper:regions', captureRegions);
    fixture.destroy();
  }
}

async function resumeScan() {
  const due = Date.now() + 500;
  start([todo('恢复扫描', due)]);
  assert.equal(overlay(), undefined);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1750);
  assert.ok(Date.now() > due);
  assert.equal(overlay(), undefined);
  const resumedAt = Date.now();
  await until(papersVisible);
  assert.equal(store.get('openPaperReminders')[0].todoId, '恢复扫描');
  return `主进程暂停约 1.75 秒，跨过到期点。解除阻塞后 ${Date.now() - resumedAt} 毫秒内由原定时扫描渲染纸片，未调用手动扫描。`;
}

async function persistence() {
  const now = Date.now();
  const todos = Array.from({ length: 4 }, (_, index) => todo(String(index), now - 10));
  start(todos);
  const readDisk = () => JSON.parse(fs.readFileSync(store.path, 'utf8'));
  const before = readDisk();
  assert.deepEqual(before.openPaperReminders.map(({ todoId, remindAt }) => ({ todoId, remindAt })), todos.map(item => ({ todoId: item.id, remindAt: item.remindAt })));
  assert.equal(BrowserWindow.getAllWindows().some(win => win.isVisible()), false);
  await until(papersVisible);
  const count = await overlay().webContents.executeJavaScript("document.querySelectorAll('.paper-object').length");
  assert.ok(count < todos.length);
  const after = readDisk();
  assert.deepEqual(after.openPaperReminders.map(({ todoId, remindAt }) => ({ todoId, remindAt })), before.openPaperReminders.map(({ todoId, remindAt }) => ({ todoId, remindAt })));
  assert.equal(after.openPaperReminders.filter(item => typeof item.shownAt === 'number').length, count);
  assert.equal(after.openPaperReminders.filter(item => item.shownAt === undefined).length, todos.length - count);
  return `窗口可见前落盘 4 条排队项；渲染 ${count} 张后仅这 ${count} 条写入 shownAt，其余 ${todos.length - count} 条仍无展示标记。`;
}

app.whenReady().then(async () => {
  buildSync({ entryPoints: [path.resolve(__dirname, '../src/main/reminder-service.ts')],
    outfile: bundle, bundle: true, platform: 'node', external: ['electron'] });
  service = require(bundle);
  const displays = screen.getAllDisplays();
  if (displays.length < 2) {
    const [{ bounds, scaleFactor }] = displays;
    const environment = `Electron 仅枚举 1 个活动显示器（${bounds.width}×${bounds.height} DIP，缩放 ${scaleFactor}）。`;
    record('混合 DPI', '待设备齐备', environment);
    record('多屏拔插与负坐标', '待设备齐备', environment + ' 单测仅覆盖负坐标布局计算。');
    record('任务栏换位置与工作区变化', '待设备齐备', environment + ' 当前 Windows 11 测试桌面未配置可移动任务栏或第二显示器。');
  }
  if (process.platform === 'win32') await test('单屏纸片区域拦截', clickThrough);
  else record('单屏纸片区域拦截', '跳过', '本次需要 Windows 交互桌面。');
  await test('恢复调度后扫描补弹', resumeScan);
  await test('展示就绪前后持久化核对', persistence);
}).catch(error => {
  failures++;
  console.error(error);
}).finally(() => {
  service?.stopReminderService();
  if (fs.existsSync(bundle)) fs.unlinkSync(bundle);
  app.exit(failures ? 1 : 0);
});
