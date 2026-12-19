import { useRef, useState } from 'react';
import { TodoProvider, useTodos } from './context/TodoContext';
import { GroupProvider } from './context/GroupContext';
import { SyncProvider, useSync } from './context/SyncContext';
import { ProjectProvider, useProjects } from './context/ProjectContext';
import { ProjectSyncProvider, useProjectSync } from './context/ProjectSyncContext';
import { TodoList } from './components/TodoList';
import { Odometer } from './components/Odometer';
import { IconGroups, IconSpark } from './components/Icons';
import { AddTodoModal } from './components/AddTodoModal';
import { EditTodoModal } from './components/EditTodoModal';
import { TodoDetailModal } from './components/TodoDetailModal';
import { GroupManagerModal } from './components/GroupManagerModal';
import { SyncSettingsModal } from './components/SyncSettingsModal';
import { ProjectBoard } from './components/ProjectBoard';
import { ProjectFormModal } from './components/ProjectFormModal';
import { ProjectDetailModal } from './components/ProjectDetailModal';
import { ProjectAiPanel } from './components/ProjectAiPanel';
import type { Todo } from './types';
import type { Project } from './types';
import './styles/index.css';

function syncLabel(state: string, at: number): string {
  if (state === 'SYNCED') {
    const d = new Date(at);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `SYNCED ${hh}:${mm}`;
  }
  if (state === 'SYNCING') return 'SYNCING…';
  if (state === 'OFF') return '同步 OFF';
  return state;
}

function AppContent(): JSX.Element {
  const appRef = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState<'tasks' | 'projects'>('tasks');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isGroupManagerOpen, setIsGroupManagerOpen] = useState(false);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isProjectFormOpen, setIsProjectFormOpen] = useState(false);
  const [isProjectDetailOpen, setIsProjectDetailOpen] = useState(false);
  const [isProjectAiOpen, setIsProjectAiOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [createdProjectId, setCreatedProjectId] = useState<string | null>(null);
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null);
  const [detailTodo, setDetailTodo] = useState<Todo | null>(null);
  const { state, deleteTodo } = useTodos();
  const { status } = useSync();
  const { projects, addProject, updateProject } = useProjects();
  const { status: projectStatus } = useProjectSync();
  const syncState = section === 'projects' ? projectStatus.state : status.state;

  const pendingCount = state.todos.filter((t) => t.status === 'pending').length;
  const completedCount = state.todos.length - pendingCount;
  const activeProjectCount = projects.filter((project) => project.status !== 'archived' && project.status !== 'done').length;
  const pad = (n: number) => String(n).padStart(2, '0');

  const handleAddTodo = () => setIsAddModalOpen(true);

  const handleEditTodo = (todo: Todo) => {
    setEditingTodo(todo);
    setIsEditModalOpen(true);
  };

  const handleDetailTodo = (todo: Todo) => {
    setDetailTodo(todo);
    setIsDetailModalOpen(true);
  };

  const handleDetailEdit = (todo: Todo) => {
    setIsDetailModalOpen(false);
    setDetailTodo(null);
    setEditingTodo(todo);
    setIsEditModalOpen(true);
  };

  const handleDetailDelete = (id: string) => {
    deleteTodo(id);
    setIsDetailModalOpen(false);
    setDetailTodo(null);
  };

  const handleProjectSubmit = (input: {
    name: string;
    summary?: string;
    status: Project['status'];
    progressMode: Project['progressMode'];
    dueAt?: number;
  }) => {
    if (editingProject) {
      updateProject(editingProject.id, input);
      setEditingProject(null);
      return;
    }
    setCreatedProjectId(addProject(input));
  };

  return (
    <div className="app-container" ref={appRef}>
      <div className="window-controls">
        <div className="main-actions">
          <button className="window-button group-manager-nav" onClick={() => setIsGroupManagerOpen(true)} aria-label="分组管理" title="分组管理">
            <IconGroups />
          </button>
        </div>
        <span className="title-brand">HengSch Todo</span>
        <div className="window-controls-right" />
      </div>
      <div className="content">
        <nav className="section-nav" aria-label="主导航">
          <button
            className={`section-tab ${section === 'tasks' ? 'active' : ''}`}
            aria-pressed={section === 'tasks'}
            onClick={() => {
              setIsProjectAiOpen(false);
              setCreatedProjectId(null);
              setSection('tasks');
            }}
          >
            <span className="section-no">01</span> Tasks <span className="section-cn">待办</span>
          </button>
          <button className={`section-tab ${section === 'projects' ? 'active' : ''}`} aria-pressed={section === 'projects'} onClick={() => setSection('projects')}>
            <span className="section-no">02</span> Projects <span className="section-cn">项目</span>
            <span className="section-count">{String(activeProjectCount).padStart(2, '0')}</span>
          </button>
        </nav>
        <header className="swiss-head">
          {section === 'tasks' ? (
            <>
              <Odometer value={pendingCount} />
              <div className="head-right">
                <span className="head-label">Tasks Remaining</span>
                <span className="head-sub">
                  <i className="sq" />
                  {pad(pendingCount)} pending · {pad(completedCount)} done
                </span>
              </div>
            </>
          ) : (
            <>
              <Odometer value={activeProjectCount} />
              <div className="head-right">
                <span className="head-label">Active Projects</span>
                <span className="head-sub">
                  <i className="sq" />
                  {pad(activeProjectCount)} active · {pad(projects.length - activeProjectCount)} done
                </span>
              </div>
            </>
          )}
        </header>
        <div className="todo-container" key={section}>
          {section === 'tasks' ? (
            <TodoList onEdit={handleEditTodo} onDetail={handleDetailTodo} />
          ) : (
            <div className="project-board-wrap">
              <ProjectBoard
                createdProjectId={createdProjectId}
                onOpen={(project) => {
                  setDetailProjectId(project.id);
                  setIsProjectDetailOpen(true);
                }}
                onEdit={(project) => {
                  setEditingProject(project);
                  setIsProjectFormOpen(true);
                }}
                onNew={() => {
                  setEditingProject(null);
                  setIsProjectFormOpen(true);
                }}
              />
            </div>
          )}
        </div>
      </div>
      <footer className="page-footer">
        <span className="foot-count">
          {section === 'tasks' ? (
            <>
              <b>{pad(pendingCount)}</b> Pending · <b>{pad(completedCount)}</b> Completed ·{' '}
              <b>{pad(state.todos.length)}</b> Total
            </>
          ) : (
            <>
              <b>{pad(activeProjectCount)}</b> Active · <b>{pad(projects.length - activeProjectCount)}</b> Done ·{' '}
              <b>{pad(projects.length)}</b> Total
            </>
          )}
        </span>
        <button
          className={`foot-sync ${syncState.endsWith('ERROR') || syncState === 'OFFLINE' ? 'error' : ''} ${syncState === 'SYNCING' ? 'busy' : ''}`}
          onClick={() => setIsSyncModalOpen(true)}
          title="同步设置"
        >
          {section === 'tasks' ? syncLabel(status.state, status.at) : `PROJECTS ${projectStatus.state}`}
        </button>
        {section === 'projects' ? (
          <div className="footer-project-actions">
            <button
              className={`foot-ai ${isProjectAiOpen ? 'on' : ''}`}
              onClick={() => setIsProjectAiOpen((v) => !v)}
              title="项目 AI"
              aria-label="项目 AI"
              aria-controls="project-ai"
              aria-expanded={isProjectAiOpen}
            >
              <IconSpark size={14} />
            </button>
            <button className="footer-add" onClick={() => { setEditingProject(null); setIsProjectFormOpen(true); }}>
              + New Project
            </button>
          </div>
        ) : (
          <button className="footer-add" onClick={handleAddTodo}>
            + Add Task
          </button>
        )}
      </footer>
      <ProjectAiPanel isOpen={isProjectAiOpen} appRef={appRef} onClose={() => setIsProjectAiOpen(false)} />
      <AddTodoModal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} />
      <EditTodoModal
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditingTodo(null);
        }}
        todo={editingTodo}
      />
      <TodoDetailModal
        isOpen={isDetailModalOpen}
        onClose={() => {
          setIsDetailModalOpen(false);
          setDetailTodo(null);
        }}
        todo={detailTodo}
        onEdit={handleDetailEdit}
        onDelete={handleDetailDelete}
      />
      <GroupManagerModal isOpen={isGroupManagerOpen} onClose={() => setIsGroupManagerOpen(false)} />
      <SyncSettingsModal isOpen={isSyncModalOpen} onClose={() => setIsSyncModalOpen(false)} />
      {isProjectFormOpen && (
        <ProjectFormModal
          onClose={() => {
            setIsProjectFormOpen(false);
            setEditingProject(null);
          }}
          project={editingProject}
          onSubmit={handleProjectSubmit}
        />
      )}
      <ProjectDetailModal
        key={detailProjectId}
        isOpen={isProjectDetailOpen}
        projectId={detailProjectId}
        onClose={() => {
          setIsProjectDetailOpen(false);
          setDetailProjectId(null);
        }}
        onEdit={(project) => {
          setIsProjectDetailOpen(false);
          setDetailProjectId(null);
          setEditingProject(project);
          setIsProjectFormOpen(true);
        }}
      />
    </div>
  );
}

function App(): JSX.Element {
  return (
    <GroupProvider>
      <TodoProvider>
        <SyncProvider>
          <ProjectProvider>
            <ProjectSyncProvider>
              <AppContent />
            </ProjectSyncProvider>
          </ProjectProvider>
        </SyncProvider>
      </TodoProvider>
    </GroupProvider>
  );
}

export default App;
