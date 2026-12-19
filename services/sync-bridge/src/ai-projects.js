const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-chat';
const TIMEOUT_MS = 60_000;
const MAX_ACTIONS = 20;

const ACTION_TYPES = new Set([
  'project.create',
  'project.update',
  'project.delete',
  'milestone.add',
  'milestone.update',
  'milestone.delete',
  'log.add',
  'progress.set'
]);

function systemPrompt(now) {
  return [
    '你是 HengSch 的项目进度助手。只输出一个 JSON 对象，不要 Markdown 代码块，不要额外解释。',
    '格式：{"reply":"给用户看的一句中文说明","actions":[动作...]}。',
    `可用动作（最多 ${MAX_ACTIONS} 条，必须严格使用下面的字段名）：`,
    '- {"type":"project.create","draft":{"name":"名称","summary":"摘要","status":"planned|active|paused|blocked|done|archived","progressMode":"manual|auto","dueAt":时间戳}}',
    '- {"type":"project.update","projectId":"已有 id","patch":{"name":"名称","summary":"摘要","status":"...","progressMode":"...","dueAt":时间戳}}',
    '- {"type":"project.delete","projectId":"已有 id"}',
    '- {"type":"milestone.add","projectId":"已有 id","title":"标题","status":"todo|doing|done|skipped","dueAt":时间戳,"weight":1}',
    '- {"type":"milestone.update","milestoneId":"已有 id","patch":{"title":"标题","status":"todo|doing|done|skipped","dueAt":时间戳,"weight":1}}',
    '- {"type":"milestone.delete","milestoneId":"已有 id"}',
    '- {"type":"log.add","projectId":"已有 id","text":"记录内容","kind":"note|decision|blocker|ai"}',
    '- {"type":"progress.set","projectId":"已有 id","progress":0到100,"note":"可选说明"}',
    '规则：',
    '- 只能引用快照里出现过的 projectId / milestoneId，禁止编造 id。',
    '- progressMode=auto 的项目进度由里程碑推导；用户要求直接改百分比时用 progress.set（会切到 manual）。',
    '- 用户只是查询时 actions 返回空数组，reply 直接回答。',
    '- 不要修改 id、createdAt、updatedAt、deviceId、deleted 等同步元数据。',
    `当前时间：${now}`
  ].join('\n');
}

function parseJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function invalidReply(message) {
  const error = new Error(message);
  error.status = 502;
  throw error;
}

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;
const projectFields = ['name', 'summary', 'color', 'status', 'progressMode', 'tags', 'dueAt'];
const milestoneFields = ['title', 'status', 'dueAt', 'weight', 'order'];

function validPatch(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => fields.includes(key));
}

/** 整批检查结构和快照引用。客户端确认时仍须按当前数据逐字段校验。 */
function validateActions(actions, snapshot) {
  if (!Array.isArray(actions)) invalidReply('AI 返回的 actions 必须是数组');
  if (actions.length > MAX_ACTIONS) invalidReply(`AI 一次最多提出 ${MAX_ACTIONS} 条变更，请拆分后重试`);
  const projectIds = new Set();
  const milestoneIds = new Set();
  for (const project of Array.isArray(snapshot?.projects) ? snapshot.projects : []) {
    if (!hasText(project?.id)) continue;
    projectIds.add(project.id);
    for (const milestone of Array.isArray(project.milestones) ? project.milestones : []) {
      if (hasText(milestone?.id)) milestoneIds.add(milestone.id);
    }
  }
  const valid = actions.every((action) => {
    if (!ACTION_TYPES.has(action?.type)) return false;
    switch (action.type) {
      case 'project.create':
        return validPatch(action.draft, projectFields) && hasText(action.draft.name);
      case 'project.update':
        return projectIds.has(action.projectId) && validPatch(action.patch, [...projectFields, 'ai']);
      case 'project.delete':
        return projectIds.has(action.projectId);
      case 'milestone.add':
        return projectIds.has(action.projectId) && hasText(action.title);
      case 'milestone.update':
        return milestoneIds.has(action.milestoneId) && validPatch(action.patch, milestoneFields);
      case 'milestone.delete':
        return milestoneIds.has(action.milestoneId);
      case 'log.add':
        return projectIds.has(action.projectId) && hasText(action.text)
          && (action.kind === undefined || ['note', 'decision', 'blocker', 'ai'].includes(action.kind));
      case 'progress.set':
        return projectIds.has(action.projectId) && Number.isFinite(action.progress)
          && action.progress >= 0 && action.progress <= 100;
    }
  });
  if (!valid) invalidReply('AI 提案含无效动作或引用了快照外的数据，已拒绝整批变更');
  return actions;
}

async function requestModel({ messages, snapshot, env }) {
  const apiKey = env.AI_API_KEY;
  if (!apiKey) {
    const error = new Error('AI 未配置：请在桥的 .env 设置 AI_API_KEY');
    error.status = 503;
    throw error;
  }
  const baseUrl = (env.AI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(env.AI_TIMEOUT_MS) || TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: env.AI_MODEL || DEFAULT_MODEL,
        messages: [
          { role: 'system', content: systemPrompt(new Date().toISOString()) },
          {
            role: 'system',
            content: `当前项目快照：\n${JSON.stringify(snapshot ?? { projects: [] }, null, 2)}`
          },
          ...messages
        ],
        temperature: 0.2,
        stream: false
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const error = new Error(`AI 请求失败（${response.status}）${text ? `：${text.slice(0, 200)}` : ''}`);
      error.status = response.status === 401 ? 502 : 502;
      throw error;
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content ?? '';
    return parseJson(content);
  } finally {
    clearTimeout(timer);
  }
}

async function callModel(request, aiClient = requestModel) {
  const parsed = await aiClient(request);
  if (typeof parsed?.reply !== 'string') invalidReply('AI 返回格式不正确，请重试');
  return { reply: parsed.reply.slice(0, 2000), actions: validateActions(parsed.actions, request.snapshot) };
}

module.exports = { callModel, parseJson, validateActions, systemPrompt, ACTION_TYPES, MAX_ACTIONS };
