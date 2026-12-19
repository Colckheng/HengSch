import { clampProgress, PROJECT_STATUS_LABELS } from '@hengsch/shared-logic';
import type { AiProjectAction, AiProjectUpdatePatch, Project, ProjectMilestone } from '../types';

export const MILESTONE_LABEL: Record<ProjectMilestone['status'], string> = {
  todo: '待开始',
  doing: '进行中',
  done: '已完成',
  skipped: '已跳过'
};

const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');

function dueLabel(time?: number) {
  if (time === undefined) return;
  if (time === null) return '清除截止日期';
  const date = new Date(Number.isFinite(Number(time)) ? Number(time) : time);
  return '截止 ' + date.toLocaleDateString('zh-CN');
}

function projectChanges(patch: AiProjectUpdatePatch) {
  return join(
    patch.name && `更名为「${patch.name}」`,
    patch.status && PROJECT_STATUS_LABELS[patch.status],
    patch.progressMode && (patch.progressMode === 'manual' ? '手动进度' : '按里程碑计算'),
    dueLabel(patch.dueAt),
    patch.summary !== undefined && (patch.summary || '清除摘要'),
    patch.color !== undefined && (patch.color || '清除颜色'),
    patch.tags !== undefined && (patch.tags?.join('、') || '清除标签'),
    patch.ai && join('AI 摘要', patch.ai.summary, patch.ai.nextAction, patch.ai.risk)
  );
}

// 提案正文来自待执行的动作，独立于模型的自然语言回复。
export function describeChange(action: AiProjectAction, projects: Project[], milestones: ProjectMilestone[]) {
  const milestone = 'milestoneId' in action ? milestones.find(m => m.id === action.milestoneId) : undefined;
  const projectId = 'projectId' in action ? action.projectId : milestone?.projectId;
  const project = projects.find(p => p.id === projectId);
  const target = project?.name ?? '项目已不可用';
  const title = milestone?.title ?? '里程碑已不可用';
  switch (action.type) {
    case 'project.create': {
      const { name, ...draft } = action.draft;
      return { target: name, detail: projectChanges(draft) };
    }
    case 'project.update':
      return { target, detail: projectChanges(action.patch) };
    case 'project.delete':
      return { target, detail: '同时删除全部里程碑和日志' };
    case 'milestone.add':
      return { target, detail: join(action.title, MILESTONE_LABEL[action.status ?? 'todo'], dueLabel(action.dueAt),
        action.weight != null && `权重 ${action.weight}`) };
    case 'milestone.update': {
      const { title: next, status, dueAt, weight, order } = action.patch;
      return { target, detail: join(next ? `${title} → ${next}` : title, status && MILESTONE_LABEL[status],
        dueLabel(dueAt), weight != null && `权重 ${weight}`, order != null && `排序 ${order}`) };
    }
    case 'milestone.delete':
      return { target, detail: title };
    case 'log.add':
      return { target, detail: join(action.kind === 'decision' && '决策', action.kind === 'blocker' && '阻塞', action.text) };
    case 'progress.set':
      return { target, detail: join(`${project ? project.progress + '% → ' : ''}${clampProgress(action.progress)}%（手动）`, action.note) };
  }
}
