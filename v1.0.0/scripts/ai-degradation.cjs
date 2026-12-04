const { app, BrowserWindow, Notification } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hengsch-ai-degradation-'));
const recordPath = path.resolve(__dirname, '../../docs/evidence/ai-assistant/manual-check-2026-10-31.md');
const now = new Date();
const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
const heading = '## 第七阶段桌面降级补测';
const scenarios = [];
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const todos = ['switch', 'offline', 'no-key', 'timeout', 'chat-key', 'chat-offline', 'voice'].map(id => ({
  id, title: '降级验收 ' + id, status: 'pending', groupId: 'default', type: 'once',
  createdAt: now.getTime(), updatedAt: now.getTime()
}));

app.setPath('userData', directory);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('window-all-closed', () => {});
process.env.HENG_SCH_BUILT = '1';
Notification.prototype.show = () => {};
const existsSync = fs.existsSync;
fs.existsSync = function (file) {
  if (typeof file === 'string' && /^ggml-.*\.bin$/i.test(path.basename(file))) return false;
  return existsSync.call(this, file);
};
fs.writeFileSync(path.join(directory, 'config.json'), JSON.stringify({
  todos, groups: [{ id: 'default', name: '未分类', color: '#999', createdAt: 1, updatedAt: 1 }],
  deviceId: 'degradation-test',
  monitorProgress: Object.fromEntries(todos.map(todo => [
    todo.id + ':' + day, { ms: 60_000, notified: false, checkpointAt: now.getTime() }
  ]))
}));

let mode = 'blocked';
let requests = 0;
let abortMs;
globalThis.fetch = async (url, options) => {
  assert.equal(new URL(url).hostname, 'api.deepseek.com');
  requests++;
  if (mode === 'offline') throw new TypeError('fetch failed');
  if (mode === 'timeout') {
    const start = performance.now();
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => {
        abortMs = Math.round(performance.now() - start);
        reject(options.signal.reason);
      }, { once: true });
    });
  }
  if (mode === 'reply' || mode === 'card') {
    let delta = { content: '文字输入可用。' };
    if (mode === 'card') {
      mode = 'reply';
      delta = { tool_calls: [{
        index: 0, id: 'visual-card', function: {
          name: 'stage_batch',
          arguments: JSON.stringify({ entries: [{ summary: '新建界面验收', action: 'create', draft: { title: '界面验收' } }] })
        }
      }] };
    }
    return new Response('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n');
  }
  throw new Error('Unexpected DeepSeek request');
};

let win;
const evaluate = code => win.webContents.executeJavaScript(code, true);
async function until(code, timeout = 6500) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await evaluate(code);
    if (result) return result;
    await wait(75);
  }
  throw new Error('等待超时 ' + code);
}
const click = selector => until(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`);
const setSettings = (apiKey, monitorVerdictEnabled) =>
  evaluate(`window.electronAPI.ai.settingsSet(${JSON.stringify({ apiKey, monitorVerdictEnabled })})`);
const storedStatus = id =>
  `window.electronAPI.store.get('todos').then(items => items.find(todo => todo.id === ${JSON.stringify(id)})?.status)`;

function record(id, status, detail) {
  const line = `| ${id} | ${status} | ${detail.replace(/[\r\n|]+/g, ' ')} |`;
  const previous = fs.readFileSync(recordPath, 'utf8');
  const separator = previous.includes('\r\n') ? '\r\n' : '\n';
  const lines = previous.trimEnd().split(/\r?\n/);
  if (!lines.includes(heading)) {
    lines.push('', heading, '', '隔离 Electron userData、测试待办、模拟 DeepSeek 请求。系统通知由脚本拦截。', '',
      '| 场景 | 结果 | 复测证据 |', '|---|---|---|');
  }
  const firstRow = lines.indexOf(heading) + 6;
  let afterTable = firstRow;
  while (lines[afterTable]?.startsWith('| ')) afterTable++;
  const index = lines.findIndex((row, position) =>
    position >= firstRow && position < afterTable && row.startsWith(`| ${id} | `));
  if (index >= 0) lines[index] = line;
  else lines.splice(afterTable, 0, line);
  fs.writeFileSync(recordPath, lines.join(separator) + separator);
  console.log(line);
}

async function runCase(id, test) {
  scenarios.push(id);
  try {
    record(id, '通过', await test());
  } catch (error) {
    record(id, '失败', error.message);
    process.exitCode = 1;
  }
}

async function monitor(id, key, enabled, behavior, expectedRequests) {
  await setSettings(key, enabled);
  mode = behavior;
  const before = requests;
  assert.equal(await evaluate(storedStatus(id)), 'pending');
  await evaluate(`window.electronAPI.monitor.configure(${JSON.stringify([{
    todoId: id, title: '降级验收 ' + id, exeName: 'hengsch-qa-fixture.exe',
    thresholdMinutes: 1, auto: true, askOnExit: false
  }])})`);
  await until(`(${storedStatus(id)}).then(status => status === 'completed')`, 27000);
  assert.equal(await evaluate("!!document.querySelector('.ai-ask')"), false);
  assert.equal(BrowserWindow.getAllWindows().filter(window => window.isVisible()).length <= 1, true);
  assert.equal(requests - before, expectedRequests);
  if (behavior === 'timeout') assert.ok(abortMs >= 7900 && abortMs < 9000, `请求取消耗时 ${abortMs}ms`);
  return `预置 1 分钟进度，待办自动完成，无询问。DeepSeek 请求 ${requests - before} 次。${behavior === 'timeout' ? '请求在 ' + abortMs + ' ms 取消。' : ''}`;
}

async function openDrawer() {
  const visible = `(() => {
    const rect = document.querySelector('.ai-input textarea')?.getBoundingClientRect();
    return rect?.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
  })()`;
  if (!await evaluate(visible)) await click('.foot-ai');
  await until(visible);
}

async function typeChat(text, send) {
  await evaluate(`(() => {
    const input = document.querySelector('.ai-input textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  if (send) {
    await wait(80);
    await evaluate(`document.querySelector('.ai-input textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
  }
}

async function completeTodo(id) {
  assert.equal(await evaluate(storedStatus(id)), 'pending');
  await until(`(() => {
    const card = [...document.querySelectorAll('.todo-card')].find(el => el.querySelector('.todo-title')?.textContent.trim() === ${JSON.stringify('降级验收 ' + id)});
    const button = card?.querySelector('.todo-checkbox');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  await until(`(${storedStatus(id)}).then(status => status === 'completed')`);
}

async function start() {
  await app.whenReady();
  const deadline = Date.now() + 15000;
  while (!win && Date.now() < deadline) {
    win = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().includes('index.html'));
    if (!win) await wait(75);
  }
  assert.ok(win, '桌面应用窗口未创建');
  await until("!!document.querySelector('.foot-ai')");
  await runCase('F-4 开关关', () => monitor('switch', 'sk-test', false, 'blocked', 0));
  await runCase('F-4 断网', () => monitor('offline', 'sk-test', true, 'offline', 1));
  await runCase('F-4 无密钥', () => monitor('no-key', '', true, 'blocked', 0));
  await runCase('F-4 8 秒超时', () => monitor('timeout', 'sk-test', true, 'timeout', 1));

  await runCase('F-5 无密钥', async () => {
    await setSettings('', false);
    await openDrawer();
    const notice = await until("document.querySelector('.ai-notice')?.innerText.includes('未配置 AI') && document.querySelector('.ai-notice').innerText.trim()");
    await completeTodo('chat-key');
    return `抽屉提示「${notice}」，已有待办可手动完成并持久化。`;
  });
  await runCase('F-5 断网', async () => {
    await setSettings('sk-test', false);
    await openDrawer();
    mode = 'offline';
    const before = requests;
    await typeChat('断网路径验收', true);
    const notice = await until("document.querySelector('.ai-err')?.innerText.includes('网络不可用') && document.querySelector('.ai-err').innerText.trim()");
    assert.equal(requests - before, 1);
    await completeTodo('chat-offline');
    return `抽屉提示「${notice}」，已有待办可手动完成并持久化。`;
  });
  await runCase('F-5 语音模型未下载', async () => {
    await openDrawer();
    const status = await evaluate('window.electronAPI.ai.voiceModelStatus()');
    assert.equal(status.state, 'missing', JSON.stringify(status));
    const title = await until("document.querySelector('.ai-mic')?.disabled && document.querySelector('.ai-mic').title");
    assert.match(title, /模型未下载/);
    mode = 'reply';
    await typeChat('语音缺失时用文字', true);
    await until("document.querySelector('.ai-drawer')?.innerText.includes('文字输入可用。')");
    await completeTodo('voice');
    return `模型状态 missing，麦克风禁用并提示「${title}」。文字发送有回复，已有待办可手动完成并持久化。`;
  });
  await runCase('F-6 运行时界面', async () => {
    await openDrawer();
    mode = 'card';
    await typeChat('生成界面验收卡片', true);
    await until("!!document.querySelector('.ai-card input') && !document.querySelector('.ai-stop')");
    await evaluate('document.activeElement.blur()');
    const style = await evaluate(`(() => {
      const drawer = getComputedStyle(document.querySelector('.ai-drawer'));
      const card = getComputedStyle(document.querySelector('.ai-card'));
      const root = getComputedStyle(document.documentElement);
      return { radius: drawer.borderRadius, line: drawer.borderLeftWidth, edge: drawer.borderLeftColor,
        cardRadius: card.borderRadius, cardShadow: card.boxShadow, scale: devicePixelRatio,
        tokens: ['--paper', '--ink', '--signal', '--hairline'].map(key => root.getPropertyValue(key).trim()) };
    })()`);
    const screenshot = path.join(directory, 'f6-drawer.png');
    const frame = await win.webContents.capturePage();
    assert.ok(!frame.isEmpty(), '未取得有效截图');
    fs.writeFileSync(screenshot, frame.toPNG());
    console.log('F6_SCREENSHOT=' + screenshot, JSON.stringify(style));
    assert.equal(style.radius, '0px');
    assert.equal(style.cardRadius, '0px');
    assert.equal(style.cardShadow, 'none');
    assert.ok(Math.abs(parseFloat(style.line) * style.scale - 1) < 0.01, JSON.stringify(style));
    assert.equal(style.edge, 'rgb(229, 229, 227)');
    assert.deepEqual(style.tokens.map(value => value.toUpperCase()), ['#FAFAF8', '#0A0A0A', '#D02F26', '#E5E5E3']);
    return `实际窗口截图 \`${screenshot}\`。抽屉与确认卡为直角，卡片无阴影。抽屉边线为 1 物理像素（${style.line} CSS，DPR ${style.scale}），令牌值 ${style.tokens.join(' / ')}。`;
  });
}

require(path.resolve(__dirname, '../dist/main/index.js'));
start().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  for (const id of ['F-4 开关关', 'F-4 断网', 'F-4 无密钥', 'F-4 8 秒超时', 'F-5 无密钥', 'F-5 断网', 'F-5 语音模型未下载', 'F-6 运行时界面']) {
    if (!scenarios.includes(id)) record(id, '跳过', '桌面测试驱动未完成初始化，详见运行错误。');
  }
  app.exit(process.exitCode || 0);
});
