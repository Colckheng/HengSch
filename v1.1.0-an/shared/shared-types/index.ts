export type TodoType = 'once' | 'recurring';

export type CycleType = 'daily' | 'weekly' | 'monthly' | 'custom';

/**
 * 云同步元数据（每条被同步的记录携带）
 * - updatedAt: 每次修改刷新，LWW 合并依据
 * - deviceId:  修改来源，updatedAt 相等时定序
 * - deleted:   墓碑标记（删除不再物理移除，同步后由对端复活是不允许的）
 */
export interface SyncedMeta {
  updatedAt?: number;
  deviceId?: string;
  deleted?: boolean;
}

/**
 * 进程监测配置（所有任务类型均可绑定）
 * - auto:     累计运行达阈值自动完成（旧行为，默认 true）
 * - askOnExit: 进程退出沿弹窗询问是否完成（新行为，默认 false）
 * 两者可单选可都选；都选时询问结果优先（可撤销自动完成）
 */
export interface MonitorConfig {
  exeName: string;
  /** 仅 auto 模式参与判定；ask-only 可缺省语义（UI 不显示） */
  thresholdMinutes: number;
  /** 缺省视为 true（旧数据兼容） */
  auto?: boolean;
  /** 缺省视为 false */
  askOnExit?: boolean;
}

/** 云同步连接配置（私钥单独存 electron-store，不入此结构） */
export interface SyncConfig {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  /** 远端 sync.json 绝对路径（支持 ~/ 开头） */
  remotePath: string;
}

/** 页脚状态机（设计 2.5） */
export type SyncState = 'OFF' | 'SYNCING' | 'SYNCED' | 'OFFLINE' | 'AUTH ERROR' | 'REMOTE ERROR';

export interface SyncStatus {
  state: SyncState;
  at: number;
  error?: string;
}

/** 同步全量载荷（本地/远端同构） */
export interface SyncPayload {
  todos: Todo[];
  groups: Group[];
}

export interface Group extends SyncedMeta {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

/* ---------------- 项目进度（独立 projects.json，不进入 sync.json） ---------------- */

export type ProjectStatus = 'planned' | 'active' | 'paused' | 'blocked' | 'done' | 'archived';

export type ProjectProgressMode = 'manual' | 'auto';

export type ProjectMilestoneStatus = 'todo' | 'doing' | 'done' | 'skipped';

export type ProjectLogKind = 'note' | 'decision' | 'blocker' | 'ai';

export type ProjectLogSource = 'user' | 'ai';

/** AI 对项目的一段可追溯判断；与人工字段隔离，避免互相覆盖 */
export interface ProjectAiSummary {
  summary?: string;
  nextAction?: string;
  risk?: string;
  updatedAt: number;
  model?: string;
  confidence?: number;
  basisLogIds?: string[];
}

export interface Project extends SyncedMeta {
  id: string;
  name: string;
  summary?: string;
  color?: string;
  status: ProjectStatus;
  createdAt: number;
  /** 0-100；progressMode=auto 时由里程碑推导并回写 */
  progress: number;
  progressMode: ProjectProgressMode;
  order: number;
  tags?: string[];
  startAt?: number;
  dueAt?: number;
  archivedAt?: number;
  ai?: ProjectAiSummary;
}

export interface ProjectMilestone extends SyncedMeta {
  id: string;
  projectId: string;
  title: string;
  status: ProjectMilestoneStatus;
  createdAt: number;
  dueAt?: number;
  doneAt?: number;
  order: number;
  /** 自动进度权重，缺省 1 */
  weight?: number;
}

export interface ProjectLog extends SyncedMeta {
  id: string;
  projectId: string;
  createdAt: number;
  /** 事件发生时间，不是记录创建时间 */
  at: number;
  text: string;
  kind?: ProjectLogKind;
  source?: ProjectLogSource;
  aiProposalId?: string;
}

/** projects.json 的全量载荷 */
export interface ProjectPayload {
  projects: Project[];
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
}

export interface ProjectFile {
  version: 1;
  projects: Project[];
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
  writer?: { deviceId: string; at: number };
}

/** 项目 AI 接口的只读快照，避免模型看到整份原始数组 */
export interface ProjectAiSnapshot {
  projects: Array<{
    id: string;
    name: string;
    status: ProjectStatus;
    progress: number;
    progressMode: ProjectProgressMode;
    summary?: string;
    dueAt?: number;
    milestones: Array<{ id: string; title: string; status: ProjectMilestoneStatus; dueAt?: number; weight?: number }>;
    recentLogs: Array<{ id: string; at: number; text: string; kind?: ProjectLogKind }>;
  }>;
}

/* ---------------- 项目 AI 动作契约（HTTP 接口与桌面 AI 可共用） ---------------- */

export interface AiProjectCreateDraft {
  name: string;
  summary?: string;
  color?: string;
  status?: ProjectStatus;
  progressMode?: ProjectProgressMode;
  tags?: string[];
  dueAt?: number;
}

export interface AiProjectUpdatePatch {
  name?: string;
  summary?: string;
  color?: string;
  status?: ProjectStatus;
  progressMode?: ProjectProgressMode;
  tags?: string[];
  dueAt?: number;
  ai?: ProjectAiSummary;
}

export type AiProjectAction =
  | { type: 'project.create'; draft: AiProjectCreateDraft }
  | { type: 'project.update'; projectId: string; patch: AiProjectUpdatePatch }
  | { type: 'project.delete'; projectId: string }
  | {
      type: 'milestone.add';
      projectId: string;
      title: string;
      status?: ProjectMilestoneStatus;
      dueAt?: number;
      weight?: number;
    }
  | {
      type: 'milestone.update';
      milestoneId: string;
      patch: Partial<Pick<ProjectMilestone, 'title' | 'status' | 'dueAt' | 'weight' | 'order'>>;
    }
  | { type: 'milestone.delete'; milestoneId: string }
  | { type: 'log.add'; projectId: string; text: string; kind?: ProjectLogKind }
  | { type: 'progress.set'; projectId: string; progress: number; note?: string };

export interface AiProjectApplyResult {
  applied: number;
  etag: string;
  state: ProjectPayload;
}

export interface TodoItem extends SyncedMeta {
  id: string;
  title: string;
  description?: string;
  type: TodoType;
  status: 'completed' | 'pending';
  createdAt: number;
  completedAt?: number;
  order: number;
  groupId?: string;
  /** 进程监测：once/recurring 均可绑定 */
  monitor?: MonitorConfig;
  /** 到点提醒触发时间戳（绝对时间，已扣除提前量）；缺省=无提醒 */
  remindAt?: number;
  /** 最近一次提醒弹出时间；弹出时盖章，防止同一次提醒反复触发 */
  remindedAt?: number;
  /** 本条选用的提前量（ms，0=到点）；循环待办完成时按它重算下一周期 remindAt */
  remindLeadMs?: number;
}

export interface RecurringTodo extends TodoItem {
  type: 'recurring';
  cycleType: CycleType;
  customCycleDays?: number;
  nextDueDate?: number;
}

export type Todo = TodoItem | RecurringTodo;

/* ---------------- AI 助手抽屉（进程内契约，非同步字段） ---------------- */

export type AiProposalKind = 'create' | 'update' | 'delete';

export interface AiCreateDraft {
  title: string;
  description?: string;
  type: 'once' | 'recurring';
  cycleType?: CycleType;
  customCycleDays?: number;
  groupId?: string;
  remindAt?: number;
  remindLeadMs?: number;
  monitor?: MonitorConfig;
}

export interface AiUpdateDraft {
  todoId: string;
  title?: string;
  /** 'clear'=移除描述 */
  description?: string | 'clear';
  groupId?: string;
  /** 数字=改到该时刻；'clear'=取消提醒 */
  remindAt?: number | 'clear';
  remindLeadMs?: number | 'clear';
  /** null=移除进程监测 */
  monitor?: MonitorConfig | null;
  /** 与主界面勾选同一套语义（循环待办走 shared-logic 的续期规则） */
  toggleStatus?: boolean;
}

export interface AiDeleteDraft {
  todoId: string;
}

export interface AiProposalBase {
  id: string;
  createdAt: number;
  /** 面向用户的一句话描述（stage_batch 总览轮必带；对话流内联展示用） */
  summary?: string;
}

export type AiProposal =
  | (AiProposalBase & { kind: 'create'; draft: AiCreateDraft })
  | (AiProposalBase & { kind: 'update'; before: Todo; draft: AiUpdateDraft })
  | (AiProposalBase & { kind: 'delete'; before: Todo; draft: AiDeleteDraft });

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatResult {
  proposals: AiProposal[];
  error?: string;
}
