import { useEffect, useMemo, useState } from 'react';
import type { Project, ProjectLog, ProjectMilestone, ProjectStatus } from '@hengsch/shared-types';
import { useProjects } from '../context/ProjectContext';

const STATUS_LABEL: Record<ProjectStatus, string> = {
  planned: '计划中',
  active: '进行中',
  paused: '已暂停',
  blocked: '受阻',
  done: '已完成',
  archived: '已归档'
};

const MILESTONE_LABEL: Record<ProjectMilestone['status'], string> = {
  todo: '待办',
  doing: '进行中',
  done: '完成',
  skipped: '跳过'
};

function dateLabel(value?: number): string {
  return value ? new Date(value).toLocaleDateString('zh-CN') : '未设置';
}

function ProjectSummary({ project, milestones, unread }: { project: Project; milestones: ProjectMilestone[]; unread?: number }): JSX.Element {
  const done = milestones.filter((milestone) => milestone.status === 'done').length;
  return (
    <>
      <div className="desktop-project-meta">
        {unread ? <span className="desktop-project-unread" title={`${unread} 条小SOU新消息`}>小SOU {unread > 9 ? '9+' : unread}</span> : null}
        <span className={`desktop-project-status status-${project.status}`}>{STATUS_LABEL[project.status]}</span>
        <span>{project.dueAt ? `截止 ${dateLabel(project.dueAt)}` : '无截止日期'}</span>
      </div>
      <h3>{project.name}</h3>
      <p>{project.summary || '还没有项目摘要。'}</p>
      <div className="desktop-project-progress">
        <span><i style={{ transform: `scaleX(${Math.max(0, Math.min(100, project.progress)) / 100})` }} /></span>
        <b>{String(project.progress).padStart(2, '0')}%</b>
      </div>
      <div className="desktop-project-foot">里程碑 {done}/{milestones.length}</div>
    </>
  );
}

function ProjectDetail({ project, milestones, logs, onClose, onEdit }: {
  project: Project;
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
  onClose: () => void;
  onEdit: (id: string, patch: Partial<Project>) => void;
}): JSX.Element {
  const [summary, setSummary] = useState(project.summary ?? '');
  const [status, setStatus] = useState<ProjectStatus>(project.status);
  const [logText, setLogText] = useState('');
  const { updateMilestone, addLog } = useProjects();

  return (
    <div className="desktop-project-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="desktop-project-modal" role="dialog" aria-modal="true" aria-label="项目详情">
        <header>
          <div>
            <span className={`desktop-project-status status-${project.status}`}>{STATUS_LABEL[project.status]}</span>
            <h2>{project.name}</h2>
          </div>
          <div className="desktop-project-modal-actions">
            <button type="button" onClick={() => void window.electronAPI.sou.open(project.id)}>问小SOU</button>
            <button type="button" onClick={onClose} aria-label="关闭项目详情">×</button>
          </div>
        </header>
        <div className="desktop-project-modal-body">
          <p className="desktop-project-detail-summary">{project.summary || '还没有项目摘要。'}</p>
          <div className="desktop-project-detail-grid">
            <span>进度 <b>{project.progress}%</b></span>
            <span>截止 <b>{dateLabel(project.dueAt)}</b></span>
            <span>里程碑 <b>{milestones.length}</b></span>
          </div>
          <section>
            <h4>里程碑</h4>
            {milestones.length ? milestones.map((milestone) => (
              <label className="desktop-project-milestone" key={milestone.id}>
                <select value={milestone.status} onChange={(event) => updateMilestone(milestone.id, { status: event.target.value as ProjectMilestone['status'] })}>
                  {Object.entries(MILESTONE_LABEL).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
                <span>{milestone.title}</span>
              </label>
            )) : <p className="desktop-project-empty">暂无里程碑</p>}
          </section>
          <section>
            <h4>最近日志</h4>
            {logs.slice(0, 5).map((log) => <p className="desktop-project-log" key={log.id}><small>{dateLabel(log.at)}</small>{log.text}</p>)}
            {!logs.length && <p className="desktop-project-empty">暂无日志</p>}
          </section>
          <details className="desktop-project-edit">
            <summary>编辑项目</summary>
            <label>状态<select value={status} onChange={(event) => setStatus(event.target.value as ProjectStatus)}>{Object.entries(STATUS_LABEL).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
            <label>摘要<textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} /></label>
            <button type="button" onClick={() => onEdit(project.id, { status, summary: summary.trim() || undefined })}>保存项目</button>
          </details>
          <form className="desktop-project-log-form" onSubmit={(event) => { event.preventDefault(); if (logText.trim()) { addLog(project.id, logText); setLogText(''); } }}>
            <input value={logText} onChange={(event) => setLogText(event.target.value)} placeholder="记录一条进展" aria-label="项目日志" />
            <button type="submit">添加日志</button>
          </form>
        </div>
      </section>
    </div>
  );
}

function ProjectRail({ project, milestones, logs, onOpenModal }: { project: Project; milestones: ProjectMilestone[]; logs: ProjectLog[]; onOpenModal: () => void }): JSX.Element {
  return (
    <aside className="desktop-project-rail" aria-label="项目详情右栏">
      <div className="desktop-project-rail-head"><span>PROJECT DETAIL</span><div><button type="button" onClick={() => void window.electronAPI.sou.open(project.id)} aria-label="问小SOU">AI</button><button type="button" onClick={onOpenModal} aria-label="打开完整项目详情">↗</button></div></div>
      <h2>{project.name}</h2>
      <p>{project.summary || '还没有项目摘要。'}</p>
      <div className="desktop-project-rail-stat"><b>{project.progress}%</b><span>进度</span><b>{milestones.filter((milestone) => milestone.status === 'done').length}/{milestones.length}</b><span>里程碑</span></div>
      <h4>最近日志</h4>
      {logs.slice(0, 3).map((log) => <p className="desktop-project-log" key={log.id}><small>{dateLabel(log.at)}</small>{log.text}</p>)}
      {!logs.length && <p className="desktop-project-empty">暂无日志</p>}
    </aside>
  );
}

export function ProjectsView({ focusProjectId }: { focusProjectId?: string | null }): JSX.Element {
  const { projects, milestones, logs, addProject, updateProject } = useProjects();
  const [modalId, setModalId] = useState<string | null>(null);
  const [railId, setRailId] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [unreadByProject, setUnreadByProject] = useState<Record<string, number>>({});
  const activeProjects = useMemo(() => projects.filter((project) => project.status !== 'done' && project.status !== 'archived'), [projects]);
  const finishedProjects = useMemo(() => projects.filter((project) => project.status === 'done' || project.status === 'archived'), [projects]);
  const findMilestones = (id: string) => milestones.filter((milestone) => milestone.projectId === id);
  const findLogs = (id: string) => logs.filter((log) => log.projectId === id).sort((a, b) => b.at - a.at);
  const modalProject = projects.find((project) => project.id === modalId) ?? null;
  const railProject = projects.find((project) => project.id === railId) ?? null;

  useEffect(() => {
    if (focusProjectId) setModalId(focusProjectId);
  }, [focusProjectId]);

  useEffect(() => {
    let alive = true;
    Promise.all(projects.map(async (project) => [project.id, await window.electronAPI.sou.unread(project.id).catch(() => 0)] as const))
      .then((entries) => { if (alive) setUnreadByProject(Object.fromEntries(entries)); });
    return () => { alive = false; };
  }, [projects]);

  const renderCard = (project: Project) => (
    <article className={`desktop-project-card${railId === project.id ? ' is-rail' : ''}`} key={project.id} onContextMenu={(event) => { event.preventDefault(); setRailId(project.id); }}>
      <button type="button" className="desktop-project-card-open" onClick={() => setModalId(project.id)} aria-label={`打开项目 ${project.name}`}>
        <ProjectSummary project={project} milestones={findMilestones(project.id)} unread={unreadByProject[project.id]} />
      </button>
      <button type="button" className="desktop-project-rail-trigger" onClick={() => setRailId(project.id)} aria-label={`在右栏打开 ${project.name}`} title="在右栏打开">▥</button>
    </article>
  );

  return (
    <div className="desktop-projects-view">
      <header className="desktop-projects-head"><div><span className="section-kicker">PROJECTS</span><h1>项目进度</h1><p>记录每个项目的状态、里程碑和最近进展。</p></div><form onSubmit={(event) => { event.preventDefault(); const name = newName.trim(); if (name) { addProject({ name }); setNewName(''); } }}><input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="新建项目" aria-label="新建项目名称" /><button type="submit">添加</button></form></header>
      {!projects.length && <div className="desktop-project-empty-board"><b>还没有项目</b><span>先添加一个项目，再记录进度和里程碑。</span></div>}
      {activeProjects.length > 0 && <section className="desktop-project-section"><header><span>进行中</span><b>{String(activeProjects.length).padStart(2, '0')}</b></header><div className="desktop-project-grid">{activeProjects.map(renderCard)}</div></section>}
      {finishedProjects.length > 0 && <section className="desktop-project-section"><header><span>归档</span><b>{String(finishedProjects.length).padStart(2, '0')}</b></header><div className="desktop-project-grid">{finishedProjects.map(renderCard)}</div></section>}
      {railProject && <ProjectRail project={railProject} milestones={findMilestones(railProject.id)} logs={findLogs(railProject.id)} onOpenModal={() => setModalId(railProject.id)} />}
      {modalProject && <ProjectDetail project={modalProject} milestones={findMilestones(modalProject.id)} logs={findLogs(modalProject.id)} onClose={() => setModalId(null)} onEdit={(id, patch) => updateProject(id, patch)} />}
    </div>
  );
}
