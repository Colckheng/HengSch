import { useRef, useState } from 'react';
import type { Project, ProjectProgressMode, ProjectStatus } from '../types';
import { PROJECT_STATUS_LABELS, PROJECT_STATUSES } from '@hengsch/shared-logic';
import { IconClose } from './Icons';
import { ModalFrame } from './ConfirmDialog';

interface ProjectFormModalProps {
  onClose: () => void;
  project?: Project | null;
  onSubmit: (input: {
    name: string;
    summary?: string;
    status: ProjectStatus;
    progressMode: ProjectProgressMode;
    dueAt?: number;
  }) => void;
}

function toDateInput(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function ProjectFormModal({ onClose, project, onSubmit }: ProjectFormModalProps): JSX.Element {
  const [name, setName] = useState(project?.name ?? '');
  const [summary, setSummary] = useState(project?.summary ?? '');
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'active');
  const [progressMode, setProgressMode] = useState<ProjectProgressMode>(project?.progressMode ?? 'auto');
  const [due, setDue] = useState(() => toDateInput(project?.dueAt));
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('请输入项目名称');
      nameRef.current?.focus({ preventScroll: true });
      nameRef.current?.scrollIntoView({ block: 'center' });
      return;
    }
    onSubmit({
      name: name.trim(),
      summary: summary.trim() || undefined,
      status,
      progressMode,
      dueAt: due ? new Date(`${due}T23:59:59`).getTime() : undefined
    });
    onClose();
  };

  return (
    <ModalFrame className="modal-content project-form" label={project ? '编辑项目' : '新建项目'} onClose={onClose}>
      <div className="modal-header">
        <h2>{project ? 'Edit Project' : 'New Project'}</h2>
        <button className="modal-close" onClick={onClose} aria-label="关闭">
          <IconClose />
        </button>
      </div>
      <form id="project-form" onSubmit={handleSubmit} className="modal-body">
        <div className="form-group">
          <label htmlFor="project-name">项目名称 *</label>
          <input
            id="project-name"
            ref={nameRef}
            aria-invalid={!!error}
            aria-describedby={error ? 'project-name-error' : undefined}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
            placeholder="例：HengBerGer 图录重构"
            autoComplete="off"
          />
          {error && <span className="form-error" role="alert" id="project-name-error">{error}</span>}
        </div>
        <div className="form-group">
          <label htmlFor="project-summary">目标 / 摘要</label>
          <textarea
            id="project-summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="这个项目要解决什么，完成标准是什么…"
            rows={3}
          />
        </div>
        <div className="form-group">
          <label htmlFor="project-status">状态</label>
          <select id="project-status" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
            {PROJECT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {PROJECT_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="project-progress-mode">进度方式</label>
          <select
            id="project-progress-mode"
            value={progressMode}
            onChange={(e) => setProgressMode(e.target.value as ProjectProgressMode)}
          >
            <option value="auto">按里程碑自动计算</option>
            <option value="manual">手动填写百分比</option>
          </select>
        </div>
        <div className="form-group">
          <label htmlFor="project-due">截止日期</label>
          <input id="project-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      </form>
      <div className="modal-footer">
        <button type="button" className="button button-secondary" onClick={onClose}>取消</button>
        <button type="submit" form="project-form" className="button button-primary">
          {project ? '保存' : '创建'}
        </button>
      </div>
    </ModalFrame>
  );
}
