const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBridge } = require('../src/server');
const { MAX_ACTIONS } = require('../src/ai-projects');

const TOKEN = 'test-token-0123456789abcdef';
const BAD_TOKEN = 'wrong-token-0123456789ab';
let dir;
let file;
let projectFile;
let server;
let base;

function req(method, pathname, { token = TOKEN, body, headers = {}, origin = base } = {}) {
  const opts = {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      ...headers
    },
    ...(body !== undefined ? { body } : {})
  };
  return fetch(`${origin}${pathname}`, opts);
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  file = path.join(dir, 'sync.json');
  projectFile = path.join(dir, 'projects.json');
  server = createBridge({
    file,
    projectFile,
    token: TOKEN,
    maxBody: 1024,
    env: {}
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('health 无鉴权可达', async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { ok: true });
});

test('缺 token / 错 token → 401', async () => {
  assert.strictEqual((await req('GET', '/sync', { token: null })).status, 401);
  assert.strictEqual((await req('GET', '/sync', { token: BAD_TOKEN })).status, 401);
  assert.strictEqual((await req('PUT', '/sync', { token: BAD_TOKEN, body: 'x' })).status, 401);
});

test('无文件 GET → etag null, state null', async () => {
  const res = await req('GET', '/sync');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { etag: null, state: null });
});

test('建档 PUT（etag null）→ 200；中文 roundtrip', async () => {
  const state = JSON.stringify({ version: 1, todos: [{ id: '测试' }], groups: [] });
  const res = await req('PUT', '/sync?etag=', { body: state });
  // query 无值 → null
  assert.strictEqual(res.status, 200);
  const { etag } = await res.json();
  assert.match(etag, /^[0-9a-f]{12}$/);

  const back = await (await req('GET', '/sync')).json();
  assert.strictEqual(back.etag, etag);
  assert.strictEqual(back.state, state);
});

test('PUT etag 不匹配 → 409 + 当前 etag；文件不被改动', async () => {
  const current = await (await req('GET', '/sync')).json();
  const body = JSON.stringify({ version: 1, todos: [], groups: [], note: 'tampered' });
  const res = await req('PUT', '/sync?etag=deadbeef0000', { body });
  assert.strictEqual(res.status, 409);
  assert.strictEqual((await res.json()).etag, current.etag);
  const after = await (await req('GET', '/sync')).json();
  assert.strictEqual(after.state, current.state);
});

test('PUT etag 匹配 → 200 新 etag', async () => {
  const current = await (await req('GET', '/sync')).json();
  const next = JSON.stringify({ version: 1, todos: [], groups: [], note: '第二版' });
  const res = await req('PUT', `/sync?etag=${current.etag}`, { body: next });
  assert.strictEqual(res.status, 200);
  const { etag } = await res.json();
  assert.notStrictEqual(etag, current.etag);
  const after = await (await req('GET', '/sync')).json();
  assert.strictEqual(after.state, next);
});

test('并发 PUT 同一 etag → 恰好一个 200 一个 409', async () => {
  const current = await (await req('GET', '/sync')).json();
  const url = `/sync?etag=${current.etag}`;
  const bodyA = JSON.stringify({ version: 1, todos: [{ id: 'writer-A' }], groups: [] });
  const bodyB = JSON.stringify({ version: 1, todos: [{ id: 'writer-B' }], groups: [] });
  const [a, b] = await Promise.all([
    req('PUT', url, { body: bodyA }),
    req('PUT', url, { body: bodyB })
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepStrictEqual(statuses, [200, 409]);
  // 胜者内容完整（原子写，无撕裂）
  const state = (await (await req('GET', '/sync')).json()).state;
  assert.ok(state === bodyA || state === bodyB, `got: ${state}`);
});

test('非法 JSON body → 400，且文件不被改动', async () => {
  const current = await (await req('GET', '/sync')).json();
  const res = await req('PUT', `/sync?etag=${current.etag}`, { body: 'not-json' });
  assert.strictEqual(res.status, 400);
  const after = await (await req('GET', '/sync')).json();
  assert.strictEqual(after.state, current.state);
});

test('合法 JSON 但缺 todos/groups → 400', async () => {
  const current = await (await req('GET', '/sync')).json();
  const res = await req('PUT', `/sync?etag=${current.etag}`, { body: JSON.stringify({ foo: 1 }) });
  assert.strictEqual(res.status, 400);
});

test('超限 body → 413', async () => {
  const current = await (await req('GET', '/sync')).json();
  const res = await req('PUT', `/sync?etag=${current.etag}`, { body: 'x'.repeat(2048) });
  assert.strictEqual(res.status, 413);
});

test('未知路径 → 404；错误方法 → 405', async () => {
  assert.strictEqual((await req('GET', '/nope')).status, 404);
  assert.strictEqual((await req('DELETE', '/sync')).status, 405);
});

test('OPTIONS 预检 → 204 + CORS 头', async () => {
  const res = await fetch(`${base}/sync`, { method: 'OPTIONS' });
  assert.strictEqual(res.status, 204);
  assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
  assert.match(res.headers.get('access-control-allow-methods') || '', /PUT/);
  assert.match(res.headers.get('access-control-allow-headers') || '', /Authorization/i);
});

test('普通请求带 CORS 头', async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
});

test('projects 未建档 → etag/state 均为 null；鉴权失败 401', async () => {
  assert.strictEqual((await req('GET', '/projects', { token: null })).status, 401);
  const res = await req('GET', '/projects');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), { etag: null, state: null });
});

test('projects 建档、etag 冲突 409、结构错误 400', async () => {
  const payload = JSON.stringify({ version: 1, projects: [{ id: 'p1' }], milestones: [], logs: [] });
  const created = await req('PUT', '/projects?etag=', { body: payload });
  assert.strictEqual(created.status, 200);
  const { etag } = await created.json();
  assert.match(etag, /^[0-9a-f]{12}$/);

  const conflict = await req('PUT', '/projects?etag=deadbeef0000', { body: payload });
  assert.strictEqual(conflict.status, 409);

  const bad = await req('PUT', `/projects?etag=${etag}`, { body: JSON.stringify({ projects: [] }) });
  assert.strictEqual(bad.status, 400);

  const back = await (await req('GET', '/projects')).json();
  assert.strictEqual(back.state, payload);
});

const messages = [{ role: 'user', content: '更新项目' }];
const snapshot = { projects: [{ id: 'p1', milestones: [{ id: 'm1' }] }] };
const aiBody = JSON.stringify({ messages, snapshot });
const create = { type: 'project.create', draft: { name: '测试项目' } };

test('AI 未配置返回 503，空消息 400，无鉴权 401', async () => {
  const missing = await req('POST', '/ai/projects', { body: aiBody });
  assert.strictEqual(missing.status, 503);
  assert.match((await missing.json()).error, /AI 未配置/);

  const empty = await req('POST', '/ai/projects', { body: JSON.stringify({ messages: [] }) });
  assert.strictEqual(empty.status, 400);

  const noAuth = await req('POST', '/ai/projects', { token: null, body: aiBody });
  assert.strictEqual(noAuth.status, 401);
});

// 只替换上游响应。保留真实 HTTP、鉴权、消息清洗和整批校验。
async function askFakeModel(actions) {
  let calls = 0;
  const mock = createBridge({
    file, projectFile, token: TOKEN, env: {},
    aiClient: async (request) => {
      calls += 1;
      assert.deepStrictEqual(request.messages, messages);
      assert.deepStrictEqual(request.snapshot, snapshot);
      return { reply: '模型回复', actions };
    }
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${mock.address().port}`;
    const res = await req('POST', '/ai/projects', { origin, body: aiBody });
    assert.strictEqual(calls, 1);
    return { status: res.status, data: await res.json() };
  } finally {
    await new Promise((resolve) => mock.close(resolve));
  }
}

test('AI 查询、正常提案和数量上限均按原顺序返回，不写项目文件', async () => {
  const before = await (await req('GET', '/projects')).json();
  const actions = [
    create,
    { type: 'milestone.update', milestoneId: 'm1', patch: { status: 'done' } },
    { type: 'log.add', projectId: 'p1', text: '已验收' }
  ];
  for (const batch of [[], actions, Array(MAX_ACTIONS).fill(create)]) {
    const { status, data } = await askFakeModel(batch);
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(data, { reply: '模型回复', actions: batch });
  }
  assert.deepStrictEqual(await (await req('GET', '/projects')).json(), before);
});

test('AI 混入未知动作、无效结构、保留字段或快照外 ID，整批拒绝且不返回部分提案', async () => {
  for (const bad of [
    { type: 'unknown' },
    { type: 'project.create', draft: {} },
    { type: 'project.update', projectId: 'p1', patch: { name: '改名', deleted: true } },
    { type: 'project.delete', projectId: 'outside' },
    { type: 'milestone.delete', milestoneId: 'outside' },
    { type: 'progress.set', projectId: 'p1', progress: 101 }
  ]) {
    const { status, data } = await askFakeModel([create, bad]);
    assert.strictEqual(status, 502, JSON.stringify(bad));
    assert.match(data.error, /整批/);
    assert.strictEqual(data.actions, undefined);
  }
});

test('AI 动作超量或不是数组时拒绝整批，不截断、不转为空提案', async () => {
  for (const actions of [Array(MAX_ACTIONS + 1).fill(create), null]) {
    const { status, data } = await askFakeModel(actions);
    assert.strictEqual(status, 502);
    assert.strictEqual(data.actions, undefined);
    assert.ok(data.error);
  }
});
