import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../types';
import { PROJECT_STATUS_LABELS } from '@hengsch/shared-logic';
import { useProjects } from '../context/ProjectContext';
import { IconEdit, IconPlus, IconTrash } from './Icons';
import { ConfirmDialog } from './ConfirmDialog';

interface ProjectBoardProps {
  createdProjectId: string | null;
  onOpen: (project: Project) => void;
  onEdit: (project: Project) => void;
  onNew: () => void;
}

const dueDate = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' });
const pad = (value: number) => String(value).padStart(2, '0');

export function ProjectBoard({ createdProjectId, onOpen, onEdit, onNew }: ProjectBoardProps): JSX.Element {
  const { projects, milestones, deleteProject } = useProjects();
  const [confirming, setConfirming] = useState<Project | null>(null);
  const inserted = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!createdProjectId || !inserted.current) return;
    inserted.current.focus({ preventScroll: true });
    inserted.current.closest('article')?.scrollIntoView({ block: 'nearest' });
  }, [createdProjectId]);

  const counts = useMemo(() => {
    const byProject = new Map<string, { total: number; done: number }>();
    for (const item of milestones) {
      const count = byProject.get(item.projectId) ?? { total: 0, done: 0 };
      count.total++;
      if (item.status === 'done') count.done++;
      byProject.set(item.projectId, count);
    }
    return byProject;
  }, [milestones]);

  const grouped = useMemo(() => {
    const active = projects.filter((p) => p.status !== 'archived' && p.status !== 'done');
    const finished = projects.filter((p) => p.status === 'archived' || p.status === 'done');
    return { active, finished };
  }, [projects]);

  if (!projects.length) {
    return (
      <div className="project-empty">
        <p>No projects yet</p>
        <p>把正在推进的事情建一个项目，里程碑会自动折算进度。</p>
        <button className="button button-primary" onClick={onNew}>
          + New Project
        </button>
      </div>
    );
  }

  const renderCard = (project: Project) => {
    const count = counts.get(project.id);
    return (
      <article
        key={project.id}
        className={`project-card status-${project.status}`}
        data-inserted={project.id === createdProjectId || undefined}
      >
        <div className="project-card-top">
          <span className={`project-status status-${project.status}`}>{PROJECT_STATUS_LABELS[project.status]}</span>
          {project.dueAt && <span className="project-due">DUE {dueDate.format(project.dueAt).replace(/\//g, '.')}</span>}
        </div>
        <h3 className="project-card-title">
          <button
            ref={project.id === createdProjectId ? inserted : undefined}
            className="project-open"
            onClick={() => onOpen(project)}
          >
            {project.name}
          </button>
        </h3>
        {project.summary && <p className="project-card-summary">{project.summary}</p>}
        <div className="project-progress-line">
          <div className="project-progress-track">
            <span style={{ transform: `scaleX(${project.progress / 100})` }} />
          </div>
          <b>{pad(project.progress)}%</b>
        </div>
        <div className="project-card-foot">
          <span>
            MILESTONES <b>{pad(count?.done ?? 0)}/{pad(count?.total ?? 0)}</b>
          </span>
          <span className="project-card-actions">
            <button
              className="todo-action-button edit"
              aria-label="编辑项目"
              onClick={() => onEdit(project)}
            >
              <IconEdit size={14} />
            </button>
            <button
              className="todo-action-button delete"
              aria-label="删除项目"
              onClick={() => setConfirming(project)}
            >
              <IconTrash size={14} />
            </button>
          </span>
        </div>
      </article>
    );
  };

  return (
    <>
      {grouped.active.length > 0 && (
        <section className="project-section">
          <header className="project-section-head">
            <span>IN PROGRESS</span>
            <b>{String(grouped.active.length).padStart(2, '0')}</b>
          </header>
          <div className="project-grid">{grouped.active.map(renderCard)}</div>
        </section>
      )}
      {grouped.finished.length > 0 && (
        <section className="project-section">
          <header className="project-section-head">
            <span>ARCHIVE</span>
            <b>{String(grouped.finished.length).padStart(2, '0')}</b>
          </header>
          <div className="project-grid">{grouped.finished.map(renderCard)}</div>
        </section>
      )}
      <button className="project-add-inline" onClick={onNew}>
        <IconPlus size={14} /> New Project
      </button>
      <ConfirmDialog
        isOpen={confirming !== null}
        title="删除项目"
        message={`确定删除「${confirming?.name ?? ''}」？其里程碑与日志会一起删除，同步后不可恢复。`}
        onConfirm={() => {
          if (confirming) deleteProject(confirming.id);
          setConfirming(null);
        }}
        onCancel={() => setConfirming(null)}
      />
    </>
  );
}
