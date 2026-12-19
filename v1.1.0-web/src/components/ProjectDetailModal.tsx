import { useState } from 'react';
import type { Project, ProjectLog, ProjectMilestone } from '../types';
import { clampProgress, PROJECT_STATUS_LABELS, PROJECT_STATUSES, MILESTONE_STATUSES } from '@hengsch/shared-logic';
import { Odometer } from './Odometer';
import { MILESTONE_LABEL } from '../utils/projectLabels';
import { useProjects } from '../context/ProjectContext';
import { IconClose, IconPlus, IconTrash } from './Icons';
import { ConfirmDialog, ModalFrame } from './ConfirmDialog';

interface ProjectDetailModalProps {
  isOpen: boolean;
  projectId: string | null;
  onClose: () => void;
  onEdit: (project: Project) => void;
}

function fmt(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString('zh-CN');
}

export function ProjectDetailModal({ isOpen, projectId, onClose, onEdit }: ProjectDetailModalProps): JSX.Element {
  const { projects, projectMilestones, projectLogs, addMilestone, updateMilestone, deleteMilestone, addLog, updateProject, deleteProject } = useProjects();
  const project = projectId ? projects.find((item) => item.id === projectId) ?? null : null;
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [logText, setLogText] = useState('');
  const [logKind, setLogKind] = useState<ProjectLog['kind']>('note');
  const [manualProgress, setManualProgress] = useState<string | null>(null);
  const [insertedId, setInsertedId] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (!isOpen || !project) return <></>;

  const milestones = projectMilestones(project.id);
  const logs = projectLogs(project.id);

  const submitMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!milestoneTitle.trim()) return;
    setInsertedId(addMilestone(project.id, { title: milestoneTitle.trim() }));
    setMilestoneTitle('');
  };

  const submitLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!logText.trim()) return;
    setInsertedId(addLog(project.id, logText, logKind));
    setLogText('');
  };

  return (
    <ModalFrame label="项目详情" onClose={onClose} className="modal-content project-detail" focusFirstField={false}>
      <div className="modal-header">
        <h2>Project</h2>
        <button className="modal-close" onClick={onClose} aria-label="关闭">
          <IconClose />
        </button>
      </div>
      <div className="modal-body">
        <div className="project-detail-head">
          <div>
            <div className="project-card-top">
              <span className={`project-status status-${project.status}`}>{PROJECT_STATUS_LABELS[project.status]}</span>
              {project.dueAt && <span className="project-due">DUE {fmt(project.dueAt)}</span>}
            </div>
            <h3 className="project-detail-title">{project.name}</h3>
          </div>
          <div className="project-detail-progress">
            <Odometer value={project.progress} />
            <span className="progress-unit">%</span>
          </div>
          {project.summary && <p className="project-detail-summary">{project.summary}</p>}
        </div>

        <div className="project-detail-controls">
          <label>
            状态
            <select value={project.status} onChange={(e) => updateProject(project.id, { status: e.target.value as Project['status'] })}>
              {PROJECT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {PROJECT_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </label>
          <label>
            进度 · {project.progressMode === 'auto' ? '自动' : '手动'}
            <span className="progress-input">
              <input
                type="number"
                aria-label="手填进度百分比"
                title="修改百分比会切换至手动进度"
                inputMode="numeric"
                min={0}
                max={100}
                value={manualProgress ?? project.progress}
                onChange={(e) => setManualProgress(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape' && manualProgress !== null) {
                    event.stopPropagation();
                    event.preventDefault();
                    setManualProgress(null);
                  }
                }}
                onBlur={() => {
                  if (manualProgress === null) return;
                  const progress = clampProgress(manualProgress);
                  if (manualProgress !== '' && progress !== project.progress) {
                    updateProject(project.id, { progress, progressMode: 'manual' });
                  }
                  setManualProgress(null);
                }}
              />
              %
            </span>
          </label>
          {project.progressMode === 'manual' && (
            <button
              type="button"
              className="progress-auto"
              title="按里程碑自动计算进度"
              onClick={() => updateProject(project.id, { progressMode: 'auto' })}
            >
              自动计算
            </button>
          )}
        </div>

        <section className="project-detail-section">
          <h4>Milestones <b>{milestones.length}</b></h4>
          <div className="milestone-list">
            {milestones.map((milestone) => (
              <div key={milestone.id} className={`milestone-row status-${milestone.status}`} data-inserted={milestone.id === insertedId || undefined}>
                <select
                  value={milestone.status}
                  onChange={(e) => updateMilestone(milestone.id, { status: e.target.value as ProjectMilestone['status'] })}
                  aria-label="里程碑状态"
                >
                  {MILESTONE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {MILESTONE_LABEL[status]}
                    </option>
                  ))}
                </select>
                <span className="milestone-title">{milestone.title}</span>
                <button className="todo-action-button delete" aria-label="删除里程碑" onClick={() => deleteMilestone(milestone.id)}>
                  <IconTrash size={13} />
                </button>
              </div>
            ))}
            {!milestones.length && <p className="project-empty-line">还没有里程碑。{project.progressMode === 'auto' && '添加后将自动计算进度。'}</p>}
          </div>
          <form className="inline-add" onSubmit={submitMilestone}>
            <input aria-label="里程碑名称" value={milestoneTitle} onChange={(e) => setMilestoneTitle(e.target.value)} placeholder="新增里程碑…" />
            <button type="submit" aria-label="添加里程碑">
              <IconPlus size={14} />
            </button>
          </form>
        </section>

        <section className="project-detail-section">
          <h4>Log <b>{logs.length}</b></h4>
          <form className="log-form" onSubmit={submitLog}>
            <select value={logKind} onChange={(e) => setLogKind(e.target.value as ProjectLog['kind'])} aria-label="日志类型">
              <option value="note">记录</option>
              <option value="decision">决策</option>
              <option value="blocker">阻塞</option>
            </select>
            <input aria-label="日志内容" value={logText} onChange={(e) => setLogText(e.target.value)} placeholder="记录进展或阻塞…" />
            <button type="submit">添加</button>
          </form>
          <div className="log-list">
            {logs.map((log) => (
              <div key={log.id} className={`log-row kind-${log.kind ?? 'note'}`} data-inserted={log.id === insertedId || undefined}>
                <span className="log-time">{new Date(log.at).toLocaleDateString('zh-CN')}</span>
                <span className="log-kind">{log.source === 'ai' ? 'AI' : log.kind ?? 'note'}</span>
                <p>{log.text}</p>
              </div>
            ))}
            {!logs.length && <p className="project-empty-line">还没有日志。进度之外的上下文都记在这里。</p>}
          </div>
        </section>
      </div>
      <div className="modal-footer">
        <button type="button" className="button button-danger" onClick={() => setConfirmingDelete(true)}>
          删除
        </button>
        <button type="button" className="button button-secondary" onClick={() => onEdit(project)}>
          编辑
        </button>
        <button type="button" className="button button-secondary" onClick={onClose}>
          关闭
        </button>
      </div>
      <ConfirmDialog
        isOpen={confirmingDelete}
        title="删除项目"
        message={`确定删除「${project.name}」？里程碑与日志会一起删除。`}
        onConfirm={() => {
          deleteProject(project.id);
          setConfirmingDelete(false);
          onClose();
        }}
        onCancel={() => setConfirmingDelete(false)}
      />
    </ModalFrame>
  );
}
