const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hengsch-sou-acceptance-'));
const configPath = path.join(directory, 'config.json');
const project = (id, name, order) => ({
  id,
  name,
  summary: `${name} 摘要`,
  status: 'active',
  progress: 40,
  progressMode: 'manual',
  order,
  createdAt: 1,
  updatedAt: 1,
  deviceId: 'sou-acceptance'
});
const initialProjects = {
  projects: [project('p1', '城市声音地图', 0), project('p2', '开放图录', 1)],
  milestones: [{ id: 'm1', projectId: 'p1', title: '首期地图', status: 'todo', order: 0, createdAt: 1, updatedAt: 1, deviceId: 'sou-acceptance' }],
  logs: []
};

app.setPath('userData', directory);
process.env.HENG_SCH_BUILT = '1';
fs.writeFileSync(configPath, JSON.stringify({
  aiSettings: { apiKey: 'sk-sou-test', model: 'deepseek-flash', monitorVerdictEnabled: false, promptLevel: 1 },
  todos: [],
  groups: [{ id: 'default', name: '未分类', color: '#999', createdAt: 1, updatedAt: 1 }],
  projects: initialProjects,
  deviceId: 'sou-acceptance'
}));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function fakeResponse(_url, init) {
  const payload = JSON.parse(init?.body || '{}');
  const question = payload.messages?.at(-1)?.content || '';
  const reply = question.includes('生成提案')
    ? { reply: '建议完成首期地图里程碑。', actions: [{ type: 'milestone.update', milestoneId: 'm1', patch: { status: 'done' } }] }
    : { reply: '当前项目状态已读取。', actions: [] };
  const text = `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(reply) } }] })}\n\ndata: [DONE]\n`;
  let sent = false;
  return {
    ok: true,
    status: 200,
    text: async () => '',
    body: { getReader: () => ({ read: async () => sent ? { done: true, value: undefined } : (sent = true, { done: false, value: Buffer.from(text) }) }) }
  };
}
global.fetch = fakeResponse;
require(path.join(__dirname, '../dist/main/index.js'));

const checks = [];
const check = (name, condition) => {
  assert.ok(condition, name);
  checks.push(name);
};
const windows = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
const mainWindow = async () => {
  for (let i = 0; i < 200; i += 1) {
    const found = windows().find((window) => window.webContents.getURL().includes('index.html'));
    if (found) return found;
    await wait(50);
  }
  throw new Error('主窗口未加载');
};
const souWindow = async () => {
  for (let i = 0; i < 200; i += 1) {
    const found = windows().find((window) => window.webContents.getURL().includes('sou.html'));
    if (found) return found;
    await wait(50);
  }
  throw new Error('小SOU窗口未加载');
};
const evaluate = async (window, code) => {
  const result = await Promise.race([
    window.webContents.executeJavaScript(code, true),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`executeJavaScript 超时：${code.slice(0, 160)}`)), 2500))
  ]);
  return result;
};
async function until(window, code, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(window, code)) return;
    await wait(50);
  }
  throw new Error(`条件超时：${code}`);
}
async function setTextarea(window, value) {
  await evaluate(window, `(() => {
    const el = document.querySelector('.sou-window-input textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}

async function run() {
  const main = await mainWindow();
  await until(main, `!!document.querySelector('.section-nav')`);
  await evaluate(main, `[...document.querySelectorAll('.section-nav button')].find((button) => button.textContent === '项目')?.click()`);
  await until(main, `!!document.querySelector('.desktop-projects-view')`);
  check('项目导航打开项目栏目', await evaluate(main, `document.querySelector('.desktop-projects-head h1')?.textContent === '项目进度'`));
  await evaluate(main, `document.querySelector('.desktop-project-card-open')?.click()`);
  await until(main, `!!document.querySelector('.desktop-project-modal')`);
  check('左键打开项目详情弹窗', await evaluate(main, `document.querySelector('.desktop-project-modal h2')?.textContent === '城市声音地图'`));
  await evaluate(main, `document.querySelector('.desktop-project-modal button[aria-label="关闭项目详情"]')?.click()`);
  await evaluate(main, `document.querySelector('.desktop-project-card')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await until(main, `!!document.querySelector('.desktop-project-rail')`);
  check('右键展开项目详情右栏', await evaluate(main, `document.querySelector('.desktop-project-rail h2')?.textContent === '城市声音地图'`));

  await evaluate(main, `window.electronAPI.sou.open('p1')`);
  const sou = await souWindow();
  await until(sou, `!!document.querySelector('.sou-window')`);
  const minimumSize = sou.getMinimumSize();
  const maximumSize = sou.getMaximumSize();
  check(`小SOU固定为420×560且不可调整大小（窗口约束 ${minimumSize[0]}×${minimumSize[1]}）`, minimumSize[0] === 420 && minimumSize[1] === 560 && maximumSize[0] === 420 && maximumSize[1] === 560 && !sou.isResizable());
  check('小SOU显示当前项目标题', await evaluate(sou, `document.querySelector('.sou-window-head p')?.textContent === '项目 · p1'`));

  await setTextarea(sou, '生成提案');
  await evaluate(sou, `document.querySelector('.sou-window-input button[type="submit"]')?.click()`);
  try {
    await until(sou, `window.souAPI.getSession('p1').then((value) => value?.pendingProposals?.some((proposal) => proposal.status === 'pending'))`);
    await until(sou, `!!document.querySelector('.sou-proposal')`);
  } catch (error) {
    console.log(`SOU after first send: ${await evaluate(sou, 'document.body.innerText')}`);
    throw error;
  }
  check('提案卡显示生成依据摘要', await evaluate(sou, `document.querySelector('.sou-proposal-meta')?.textContent.includes('参考 1 个项目') && !!document.querySelector('.sou-proposal-basis')`));
  await evaluate(sou, `document.querySelector('.sou-proposal-basis summary')?.click()`);
  check('提案依据可展开项目快照', await evaluate(sou, `document.querySelector('.sou-proposal-basis li')?.textContent.includes('城市声音地图')`));
  await evaluate(sou, `[...document.querySelectorAll('.sou-proposal-actions button')].find((button) => button.textContent.includes('确认应用'))?.click()`);
  await until(main, `window.electronAPI.store.get('projects').then((value) => value.milestones?.find((item) => item.id === 'm1')?.status === 'done')`);
  check('确认提案写入项目', true);

  await setTextarea(sou, '生成提案');
  await evaluate(sou, `document.querySelector('.sou-window-input button[type="submit"]')?.click()`);
  await until(sou, `window.souAPI.getSession('p1').then((value) => value?.pendingProposals?.some((proposal) => proposal.status === 'pending'))`);
  await until(sou, `!!document.querySelector('.sou-proposal')`);
  const archived = JSON.parse(JSON.stringify(initialProjects));
  archived.projects = archived.projects.map((item) => item.id === 'p1' ? { ...item, status: 'archived', updatedAt: 2 } : item);
  await evaluate(main, `window.electronAPI.store.set('projects', ${JSON.stringify(archived)})`);
  try {
    await until(sou, `!!document.querySelector('.sou-result.stale')`, 3000);
  } catch (error) {
    console.log(`SOU after archive: ${await evaluate(sou, 'document.body.innerText')}`);
    throw error;
  }
  check('项目归档后提案立即置灰', await evaluate(sou, `document.querySelector('.sou-result.stale')?.textContent.includes('项目已删除或归档')`));

  await evaluate(main, `window.electronAPI.sou.open('p2')`);
  await until(sou, `document.querySelector('.sou-window-head p')?.textContent === '项目 · p2'`);
  check('切换项目后小SOU标题更新', true);
  await setTextarea(sou, '跨项目草稿');
  // 草稿采用 300ms 防抖写盘，确认 IPC 读回已落盘再关闭窗口。
  await until(sou, `window.souAPI.getSession('p2').then((value) => value?.draft === '跨项目草稿')`, 5000);
  // 关闭当前 renderer 时，executeJavaScript 的 Promise 会随页面销毁而悬挂。
  // 从验收宿主直接关闭 BrowserWindow，再等待窗口消失。
  sou.close();
  for (let i = 0; i < 100; i += 1) {
    if (!windows().some((window) => window.webContents.getURL().includes('sou.html'))) break;
    await wait(50);
  }
  await evaluate(main, `window.electronAPI.sou.open('p2')`);
  const reopened = await souWindow();
  await until(reopened, `document.querySelector('.sou-window-head p')?.textContent === '项目 · p2'`);
  await until(reopened, `document.querySelector('.sou-window-input textarea')?.value === '跨项目草稿'`);
  check('关闭后恢复项目草稿', await evaluate(reopened, `document.querySelector('.sou-window-input textarea')?.value === '跨项目草稿'`));
  reopened.close();
  console.log(JSON.stringify({ passed: checks.length, total: checks.length, checks, userData: directory }));
  app.quit();
}

run().catch((error) => {
  console.error(`sou-acceptance FAILED: ${error.stack || error.message}`);
  app.quit();
  process.exitCode = 1;
});
