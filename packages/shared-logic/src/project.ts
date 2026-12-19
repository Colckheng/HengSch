import type {
  AiProjectAction,
  ProjectAiSnapshot,
  Project,
  ProjectFile,
  ProjectLog,
  ProjectMilestone,
  ProjectPayload,
  ProjectStatus
} from '@hengsch/shared-types';
import { mergeCollection, normalizeSynced, TOMBSTONE_TTL_MS } from './sync';

export const PROJECT_STATUSES: ProjectStatus[] = ['planned', 'active', 'paused', 'blocked', 'done', 'archived'];

export const MILESTONE_STATUSES = ['todo', 'doing', 'done', 'skipped'] as const;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: '计划中',
  active: '进行中',
  paused: '已暂停',
  blocked: '受阻',
  done: '已完成',
  archived: '已归档'
};

/** 0-100 的整数进度；非法值按 0 处理 */
export function clampProgress(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** 里程碑完成率：done=满权重，doing=一半，skipped 不计入分母 */
export function deriveProgress(milestones: ProjectMilestone[]): number {
  const counted = milestones.filter((m) => !m.deleted && m.status !== 'skipped');
  if (!counted.length) return 0;
  const total = counted.reduce((sum, m) => sum + Math.max(0, m.weight ?? 1), 0);
  if (total <= 0) return 0;
  const done = counted.reduce((sum, m) => {
    const weight = Math.max(0, m.weight ?? 1);
    if (m.status === 'done') return sum + weight;
    if (m.status === 'doing') return sum + weight * 0.5;
    return sum;
  }, 0);
  return clampProgress((done / total) * 100);
}

/**
 * 合并后重算 auto 项目的进度。写回 progress 是为了让其他端/其他视图
 * 不必再跑一遍推导；它不参与 LWW 判定，merge 时总是以里程碑为准。
 */
export function refreshAutoProgress(projects: Project[], milestones: ProjectMilestone[]): Project[] {
  const byProject = new Map<string, ProjectMilestone[]>();
  for (const milestone of milestones) {
    if (milestone.deleted) continue;
    const list = byProject.get(milestone.projectId) ?? [];
    list.push(milestone);
    byProject.set(milestone.projectId, list);
  }
  return projects.map((project) => {
    if (project.deleted || project.progressMode !== 'auto') return project;
    const next = deriveProgress(byProject.get(project.id) ?? []);
    return project.progress === next ? project : { ...project, progress: next };
  });
}

function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function sortMilestones(milestones: ProjectMilestone[]): ProjectMilestone[] {
  return [...milestones].sort((a, b) => {
    if (a.projectId !== b.projectId) return a.projectId < b.projectId ? -1 : 1;
    if (a.order !== b.order) return a.order - b.order;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function sortLogs(logs: ProjectLog[]): ProjectLog[] {
  return [...logs].sort((a, b) => {
    if (a.at !== b.at) return b.at - a.at;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * 项目三集合合并：
 * - 逐条 LWW + 30 天墓碑清除（复用 sync.ts 的 mergeCollection）
 * - 孤儿里程碑/日志直接丢弃（项目没有 'default' 可改绑）
 * - 排序键跨端确定，避免每轮生成不同 JSON 造成 etag 抖动
 */
export function mergeProjectStates(
  local: Partial<ProjectPayload>,
  remote: Partial<ProjectPayload>,
  now: number
): ProjectPayload {
  const projects = mergeCollection<Project>(
    (local.projects ?? []).map(normalizeSynced),
    (remote.projects ?? []).map(normalizeSynced),
    now
  );
  const visibleProjectIds = new Set(projects.filter((p) => !p.deleted).map((p) => p.id));

  const milestones = mergeCollection<ProjectMilestone>(
    (local.milestones ?? []).map(normalizeSynced),
    (remote.milestones ?? []).map(normalizeSynced),
    now
  ).filter((m) => visibleProjectIds.has(m.projectId));

  const logs = mergeCollection<ProjectLog>(
    (local.logs ?? []).map(normalizeSynced),
    (remote.logs ?? []).map(normalizeSynced),
    now
  ).filter((log) => visibleProjectIds.has(log.projectId));

  const withProgress = refreshAutoProgress(projects, milestones);
  return {
    projects: sortProjects(withProgress),
    milestones: sortMilestones(milestones),
    logs: sortLogs(logs)
  };
}

export function parseProjectFile(text: string): ProjectFile | null {
  try {
    const data = JSON.parse(text) as ProjectFile;
    if (!data || !Array.isArray(data.projects) || !Array.isArray(data.milestones) || !Array.isArray(data.logs)) {
      return null;
    }
    if (data.version !== 1) return null;
    return data;
  } catch {
    return null;
  }
}

/** 只保留可见记录，供 UI/导出使用 */
export function visibleProjectPayload(payload: ProjectPayload): ProjectPayload {
  const projects = payload.projects.filter((p) => !p.deleted);
  const ids = new Set(projects.map((p) => p.id));
  return {
    projects: sortProjects(projects),
    milestones: sortMilestones(payload.milestones.filter((m) => !m.deleted && ids.has(m.projectId))),
    logs: sortLogs(payload.logs.filter((log) => !log.deleted && ids.has(log.projectId)))
  };
}

/* ---------------- AI 动作校验与落盘（同步桥与桌面端共用） ---------------- */

const MAX_NAME = 120;
const MAX_SUMMARY = 2000;
const MAX_LOG = 4000;
const MAX_TAGS = 12;
const MAX_TAG = 24;

export interface ProjectApplyContext {
  now: number;
  deviceId: string;
  newId: () => string;
}

function fail(message: string): never {
  throw new Error(message);
}

function readString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label}不能为空`);
  const text = value.trim();
  if (text.length > max) fail(`${label}最长 ${max} 字`);
  return text;
}

function readOptionalString(value: unknown, label: string, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') fail(`${label}必须是文本`);
  const text = value.trim();
  if (text.length > max) fail(`${label}最长 ${max} 字`);
  return text || undefined;
}

function readTime(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  const n = typeof value === 'string' && !/^\d+$/.test(value) ? Date.parse(value) : Number(value);
  if (!Number.isFinite(n)) fail(`${label}必须是时间戳或 ISO 8601 时间`);
  return Math.round(n);
}

function readTags(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) fail('tags 必须是数组');
  if (value.length > MAX_TAGS) fail(`tags 最多 ${MAX_TAGS} 个`);
  return value.map((tag) => readString(tag, '标签', MAX_TAG));
}

function readStatus(value: unknown): ProjectStatus | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !PROJECT_STATUSES.includes(value as ProjectStatus)) {
    fail(`status 只能是 ${PROJECT_STATUSES.join('/')}`);
  }
  return value as ProjectStatus;
}

function readProgressMode(value: unknown): 'manual' | 'auto' | undefined {
  if (value === undefined || value === null) return undefined;
  if (value !== 'manual' && value !== 'auto') fail('progressMode 只能是 manual 或 auto');
  return value;
}

function readMilestoneStatus(value: unknown): 'todo' | 'doing' | 'done' | 'skipped' | undefined {
  if (value === undefined || value === null) return undefined;
  if (value !== 'todo' && value !== 'doing' && value !== 'done' && value !== 'skipped') {
    fail('milestone.status 只能是 todo/doing/done/skipped');
  }
  return value;
}

function readWeight(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) fail('weight 必须是非负数');
  return n;
}

function touch<T extends { updatedAt?: number; createdAt: number }>(record: T, ctx: ProjectApplyContext): T {
  return { ...record, updatedAt: Math.max(ctx.now, (record.updatedAt ?? record.createdAt) + 1), deviceId: ctx.deviceId };
}

function findProject(state: ProjectPayload, id: string): Project {
  const project = state.projects.find((p) => p.id === id && !p.deleted);
  if (!project) fail('项目不存在或已删除');
  return project;
}

function findMilestone(state: ProjectPayload, id: string): ProjectMilestone {
  const milestone = state.milestones.find((m) => m.id === id && !m.deleted);
  if (!milestone) fail('里程碑不存在或已删除');
  return milestone;
}

function applyOne(state: ProjectPayload, action: AiProjectAction, ctx: ProjectApplyContext): ProjectPayload {
  switch (action.type) {
    case 'project.create': {
      const order = state.projects.filter((p) => !p.deleted).reduce((max, p) => Math.max(max, p.order), -1) + 1;
      const project: Project = {
        id: ctx.newId(),
        name: readString(action.draft?.name, '项目名称', MAX_NAME),
        summary: readOptionalString(action.draft?.summary, '项目摘要', MAX_SUMMARY),
        color: readOptionalString(action.draft?.color, '颜色', 32),
        status: readStatus(action.draft?.status) ?? ('planned' as ProjectStatus),
        progress: 0,
        progressMode: readProgressMode(action.draft?.progressMode) ?? ('auto' as const),
        order,
        tags: readTags(action.draft?.tags),
        dueAt: readTime(action.draft?.dueAt, '截止时间'),
        createdAt: ctx.now,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId
      };
      return { ...state, projects: [...state.projects, project] };
    }
    case 'project.update': {
      const current = findProject(state, action.projectId);
      const patch = action.patch ?? {};
      const next = touch(current, ctx);
      if (patch.name !== undefined) next.name = readString(patch.name, '项目名称', MAX_NAME);
      if (patch.summary !== undefined) next.summary = readOptionalString(patch.summary, '项目摘要', MAX_SUMMARY);
      if (patch.color !== undefined) next.color = readOptionalString(patch.color, '颜色', 32);
      if (patch.status !== undefined) next.status = readStatus(patch.status) ?? next.status;
      if (patch.progressMode !== undefined) next.progressMode = readProgressMode(patch.progressMode) ?? next.progressMode;
      if (patch.tags !== undefined) next.tags = readTags(patch.tags);
      if (patch.dueAt !== undefined) next.dueAt = readTime(patch.dueAt, '截止时间');
      if (patch.ai !== undefined) {
        next.ai = {
          summary: readOptionalString(patch.ai.summary, 'AI 摘要', MAX_SUMMARY),
          nextAction: readOptionalString(patch.ai.nextAction, 'AI 下一步', MAX_SUMMARY),
          risk: readOptionalString(patch.ai.risk, 'AI 风险', MAX_SUMMARY),
          updatedAt: ctx.now,
          model: readOptionalString(patch.ai.model, '模型', 80),
          confidence: typeof patch.ai.confidence === 'number' ? Math.min(1, Math.max(0, patch.ai.confidence)) : undefined,
          basisLogIds: Array.isArray(patch.ai.basisLogIds)
            ? patch.ai.basisLogIds.filter((id): id is string => typeof id === 'string')
            : undefined
        };
      }
      return { ...state, projects: state.projects.map((p) => (p.id === next.id ? next : p)) };
    }
    case 'project.delete': {
      const current = findProject(state, action.projectId);
      const deleted = { ...touch(current, ctx), deleted: true };
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === deleted.id ? deleted : p)),
        milestones: state.milestones.map((m) => (m.projectId === deleted.id ? { ...touch(m, ctx), deleted: true } : m)),
        logs: state.logs.map((log) => (log.projectId === deleted.id ? { ...touch(log, ctx), deleted: true } : log))
      };
    }
    case 'milestone.add': {
      const project = findProject(state, action.projectId);
      const order = state.milestones
        .filter((m) => !m.deleted && m.projectId === project.id)
        .reduce((max, m) => Math.max(max, m.order), -1) + 1;
      const milestone: ProjectMilestone = {
        id: ctx.newId(),
        projectId: project.id,
        title: readString(action.title, '里程碑标题', MAX_NAME),
        status: readMilestoneStatus(action.status) ?? 'todo',
        dueAt: readTime(action.dueAt, '里程碑截止时间'),
        weight: readWeight(action.weight),
        order,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId
      };
      return { ...state, milestones: [...state.milestones, milestone] };
    }
    case 'milestone.update': {
      const current = findMilestone(state, action.milestoneId);
      const patch = action.patch ?? {};
      const next = touch(current, ctx);
      if (patch.title !== undefined) next.title = readString(patch.title, '里程碑标题', MAX_NAME);
      if (patch.status !== undefined) {
        next.status = readMilestoneStatus(patch.status)!;
        next.doneAt = next.status === 'done' ? ctx.now : undefined;
      }
      if (patch.dueAt !== undefined) next.dueAt = readTime(patch.dueAt, '里程碑截止时间');
      if (patch.weight !== undefined) next.weight = readWeight(patch.weight);
      if (patch.order !== undefined && Number.isFinite(Number(patch.order))) next.order = Number(patch.order);
      return { ...state, milestones: state.milestones.map((m) => (m.id === next.id ? next : m)) };
    }
    case 'milestone.delete': {
      const current = findMilestone(state, action.milestoneId);
      const deleted = { ...touch(current, ctx), deleted: true };
      return { ...state, milestones: state.milestones.map((m) => (m.id === deleted.id ? deleted : m)) };
    }
    case 'log.add': {
      const project = findProject(state, action.projectId);
      const log: ProjectLog = {
        id: ctx.newId(),
        projectId: project.id,
        text: readString(action.text, '日志内容', MAX_LOG),
        kind: action.kind ?? 'note',
        source: 'ai',
        at: ctx.now,
        createdAt: ctx.now,
        updatedAt: ctx.now,
        deviceId: ctx.deviceId
      };
      return { ...state, logs: [...state.logs, log] };
    }
    case 'progress.set': {
      const current = findProject(state, action.projectId);
      const next = { ...touch(current, ctx), progress: clampProgress(action.progress), progressMode: 'manual' as const };
      const log: ProjectLog | null = action.note
        ? {
            id: ctx.newId(),
            projectId: next.id,
            text: readString(action.note, '进度说明', MAX_LOG),
            kind: 'note',
            source: 'ai',
            at: ctx.now,
            createdAt: ctx.now,
            updatedAt: ctx.now,
            deviceId: ctx.deviceId
          }
        : null;
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === next.id ? next : p)),
        logs: log ? [...state.logs, log] : state.logs
      };
    }
    default:
      fail('未知的项目动作');
  }
}

/** 应用一组 AI 动作；任一条失败整批抛错，调用方不应写盘 */
export function applyProjectActions(
  state: ProjectPayload,
  actions: AiProjectAction[],
  ctx: ProjectApplyContext
): ProjectPayload {
  if (!Array.isArray(actions) || actions.length === 0) fail('actions 必须是非空数组');
  if (actions.length > 20) fail('一次最多应用 20 条动作');
  let next = state;
  for (const action of actions) {
    if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') {
      fail('动作格式不正确');
    }
    next = applyOne(next, action, ctx);
  }
  return { ...next, projects: refreshAutoProgress(next.projects, next.milestones) };
}

/** 给 AI 的只读快照：截断条数与日志长度，避免上下文膨胀 */
export function buildProjectSnapshot(payload: ProjectPayload, maxProjects = 30, logsPerProject = 5): ProjectAiSnapshot {
  const visible = visibleProjectPayload(payload);
  return {
    projects: visible.projects.slice(0, maxProjects).map((project) => ({
      id: project.id,
      name: project.name,
      status: project.status,
      progress: project.progress,
      progressMode: project.progressMode,
      summary: project.summary,
      dueAt: project.dueAt,
      milestones: visible.milestones
        .filter((m) => m.projectId === project.id)
        .map((m) => ({ id: m.id, title: m.title, status: m.status, dueAt: m.dueAt, weight: m.weight })),
      recentLogs: visible.logs
        .filter((log) => log.projectId === project.id)
        .slice(0, logsPerProject)
        .map((log) => ({ id: log.id, at: log.at, text: log.text.slice(0, 500), kind: log.kind }))
    }))
  };
}

export function purgeExpiredProjectTombstones(payload: ProjectPayload, now: number): ProjectPayload {
  const keep = <T extends { deleted?: boolean; updatedAt?: number; createdAt: number }>(list: T[]) =>
    list.filter((record) => !record.deleted || (record.updatedAt ?? record.createdAt) >= now - TOMBSTONE_TTL_MS);
  return { projects: keep(payload.projects), milestones: keep(payload.milestones), logs: keep(payload.logs) };
}
