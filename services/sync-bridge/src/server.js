const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { checkAuth } = require('./auth');
const { callModel } = require('./ai-projects');

const MAX_BODY = 8 * 1024 * 1024;

// Web 端（浏览器）跨域访问需要 CORS；token 走 Authorization 头，PUT 会触发 OPTIONS 预检
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400'
};

/** 从 .env 与 process.env 读配置（process.env 优先） */
function loadEnv(dir) {
  const env = {};
  const file = path.join(dir, '.env');
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (m && m[2]) {
        // trim 去掉尾随空白：旧写法 `(.*)\s*$` 会把 "abc " 的尾空格吃进值里 → 401 极难排查
        const value = m[2].trim();
        if (value && !value.startsWith('#')) {
          env[m[1]] = value.replace(/^["']|["']$/g, '');
        }
      }
    }
  } catch {
    /* .env 可选 */
  }
  return { ...env, ...process.env };
}

function etagOf(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function createBridge({
  file,
  projectFile = path.join(path.dirname(file), 'projects.json'),
  token,
  maxBody = MAX_BODY,
  env = process.env,
  aiClient
}) {
  // 写串行化：check+write 必须原子成对，防止并发 PUT 双双通过 etag 检查
  let writeChain = Promise.resolve();
  let projectWriteChain = Promise.resolve();
  let tmpSeq = 0;

  function readState() {
    return fs.promises.readFile(file).then(
      (buf) => ({ etag: etagOf(buf), state: buf.toString('utf8') }),
      (err) => {
        if (err.code === 'ENOENT') return { etag: null, state: null };
        throw err;
      }
    );
  }

  function atomicWrite(target, content) {
    const tmp = `${target}.tmp.${process.pid}.${tmpSeq++}`;
    return fs.promises
      .writeFile(tmp, content, { mode: 0o600, flag: 'wx' })
      .then(() => fs.promises.rename(tmp, target))
      .catch(async (err) => {
        await fs.promises.unlink(tmp).catch(() => {});
        throw err;
      });
  }

  function putSync(req, res, url) {
    const chunks = [];
    let size = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBody) {
        aborted = true;
        sendJson(res, 413, { error: 'body too large' });
        // 等响应发完再断开，避免立即 destroy 截断 413 响应体
        res.on('finish', () => req.destroy());
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const body = Buffer.concat(chunks);
      // 结构校验：任意持 token 的客户端都能 PUT，不校验会让 null/垃圾元素写进文件，
      // 导致其它端下次合并读属性抛错，且被误分类为 OFFLINE（误导排查方向）
      let parsed;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        sendJson(res, 400, { error: 'body must be valid JSON' });
        return;
      }
      if (!parsed || !Array.isArray(parsed.todos) || !Array.isArray(parsed.groups)) {
        sendJson(res, 400, { error: 'body must be a sync payload ({ todos, groups })' });
        return;
      }
      const expected = url.searchParams.get('etag'); // null = 客户端侧无文件

      const task = writeChain.then(async () => {
        const current = await readState();
        if (current.etag !== null && current.etag !== expected) {
          return { status: 409, payload: { etag: current.etag } };
        }
        await atomicWrite(file, body);
        return { status: 200, payload: { etag: etagOf(body) } };
      });
      writeChain = task.catch(() => {});

      task.then(
        ({ status, payload }) => sendJson(res, status, payload),
        (err) => {
          console.error('[bridge] write failed:', err);
          sendJson(res, 500, { error: 'write failed' });
        }
      );
    });

    req.on('error', () => {});
  }

  function readStateOf(target) {
    return fs.promises.readFile(target).then(
      (buf) => ({ etag: etagOf(buf), state: buf.toString('utf8') }),
      (err) => {
        if (err.code === 'ENOENT') return { etag: null, state: null };
        throw err;
      }
    );
  }

  function readBody(req, res, done) {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBody) {
        aborted = true;
        sendJson(res, 413, { error: 'body too large' });
        res.on('finish', () => req.destroy());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      done(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => {});
  }

  function putProjects(req, res, url) {
    readBody(req, res, (text) => {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        sendJson(res, 400, { error: 'body must be valid JSON' });
        return;
      }
      if (!parsed || !Array.isArray(parsed.projects) || !Array.isArray(parsed.milestones) || !Array.isArray(parsed.logs)) {
        sendJson(res, 400, { error: 'body must be a project payload ({ projects, milestones, logs })' });
        return;
      }
      const expected = url.searchParams.get('etag');
      const task = projectWriteChain.then(async () => {
        const current = await readStateOf(projectFile);
        if (current.etag !== null && current.etag !== expected) {
          return { status: 409, payload: { etag: current.etag } };
        }
        const body = Buffer.from(JSON.stringify(parsed), 'utf8');
        await atomicWrite(projectFile, body);
        return { status: 200, payload: { etag: etagOf(body) } };
      });
      projectWriteChain = task.catch(() => {});
      task.then(
        ({ status, payload }) => sendJson(res, status, payload),
        (err) => {
          console.error('[bridge] project write failed:', err);
          sendJson(res, 500, { error: 'write failed' });
        }
      );
    });
  }

  function postAiProjects(req, res) {
    readBody(req, res, (text) => {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        sendJson(res, 400, { error: 'body must be valid JSON' });
        return;
      }
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : null;
      if (!messages || messages.length === 0) {
        sendJson(res, 400, { error: 'messages 必须是非空数组' });
        return;
      }
      const clean = messages
        .slice(-20)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
      if (!clean.length) {
        sendJson(res, 400, { error: 'messages 中没有有效内容' });
        return;
      }
      callModel({ messages: clean, snapshot: parsed?.snapshot, env }, aiClient)
        .then((result) => sendJson(res, 200, result))
        .catch((error) => {
          console.error('[bridge] ai failed:', error);
          sendJson(res, error.status || 500, { error: error.message || 'AI 请求失败' });
        });
    });
  }

  const server = http.createServer((req, res) => {
    const started = Date.now();
    let url;
    try {
      url = new URL(req.url, 'http://bridge');
    } catch {
      res.writeHead(400, CORS_HEADERS);
      res.end();
      return;
    }
    const finish = (status) => {
      console.log(`${req.method} ${url.pathname} ${status} ${Date.now() - started}ms`);
    };
    res.on('finish', () => finish(res.statusCode));

    // CORS 预检（浏览器跨域 PUT/带 Authorization 的请求先发 OPTIONS）
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if (url.pathname === '/health' && req.method === 'GET') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url.pathname === '/projects') {
      if (!checkAuth(req, token)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return;
      }
      if (req.method === 'GET') {
        readStateOf(projectFile).then(
          (state) => sendJson(res, 200, state),
          (err) => {
            console.error('[bridge] project read failed:', err);
            sendJson(res, 500, { error: 'read failed' });
          }
        );
        return;
      }
      if (req.method === 'PUT') {
        putProjects(req, res, url);
        return;
      }
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (url.pathname === '/ai/projects') {
      if (!checkAuth(req, token)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return;
      }
      if (req.method === 'POST') {
        postAiProjects(req, res);
        return;
      }
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (url.pathname !== '/sync') {
      sendJson(res, 404, { error: 'not found' });
      return;
    }

    if (!checkAuth(req, token)) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET') {
      readState().then(
        (state) => sendJson(res, 200, state),
        (err) => {
          console.error('[bridge] read failed:', err);
          sendJson(res, 500, { error: 'read failed' });
        }
      );
      return;
    }

    if (req.method === 'PUT') {
      putSync(req, res, url);
      return;
    }

    sendJson(res, 405, { error: 'method not allowed' });
  });

  return server;
}

if (require.main === module) {
  const env = loadEnv(__dirname + '/..');
  const file = env.SYNC_FILE;
  const projectFile = env.PROJECT_FILE || path.join(path.dirname(file || '.'), 'projects.json');
  const token = env.SYNC_TOKEN;
  const port = parseInt(env.SYNC_PORT || '8642', 10);

  if (!file || !token || token.length < 8) {
    console.error('[bridge] SYNC_FILE and SYNC_TOKEN (>=8 chars) are required; refusing to start');
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  const server = createBridge({ file, projectFile, token, env });
  server.listen(port, '0.0.0.0', () => {
    console.log(`[bridge] listening on 0.0.0.0:${port} file=${file}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  // 兜底：未捕获异常记录后退出（systemd Restart=always 会拉起），避免无声崩溃
  process.on('uncaughtException', (err) => {
    console.error('[bridge] uncaughtException:', err);
    process.exit(1);
  });
}

module.exports = { createBridge };
