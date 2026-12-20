/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useReducer, useRef, type ReactNode } from 'react';
import { refreshAutoProgress } from '@hengsch/shared-logic';
import type { Project, ProjectLog, ProjectMilestone, ProjectPayload, ProjectProgressMode, ProjectStatus } from '@hengsch/shared-types';

interface ProjectState extends ProjectPayload {
  isInitialized: boolean;
}

type ProjectAction =
  | { type: 'SET_ALL'; payload: ProjectPayload }
  | { type: 'ADD_PROJECT'; payload: Project }
  | { type: 'UPDATE_PROJECT'; payload: { id: string; patch: Partial<Project> } }
  | { type: 'DELETE_PROJECT'; payload: { id: string } }
  | { type: 'ADD_MILESTONE'; payload: ProjectMilestone }
  | { type: 'UPDATE_MILESTONE'; payload: { id: string; patch: Partial<ProjectMilestone> } }
  | { type: 'DELETE_MILESTONE'; payload: { id: string } }
  | { type: 'ADD_LOG'; payload: ProjectLog };

interface ProjectContextValue {
  projects: Project[];
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
  isInitialized: boolean;
  addProject: (input: { name: string; summary?: string; status?: ProjectStatus; progressMode?: ProjectProgressMode; dueAt?: number }) => string;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  addMilestone: (projectId: string, title: string) => string;
  updateMilestone: (id: string, patch: Partial<ProjectMilestone>) => void;
  deleteMilestone: (id: string) => void;
  addLog: (projectId: string, text: string, kind?: ProjectLog['kind']) => string;
  projectMilestones: (projectId: string) => ProjectMilestone[];
  projectLogs: (projectId: string) => ProjectLog[];
}

const EMPTY: ProjectPayload = { projects: [], milestones: [], logs: [] };
const ProjectContext = createContext<ProjectContextValue | undefined>(undefined);

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function reduceState(state: ProjectState, action: ProjectAction): ProjectState {
  let next: ProjectState;
  switch (action.type) {
    case 'SET_ALL':
      return { ...state, ...action.payload, isInitialized: true };
    case 'ADD_PROJECT':
      next = { ...state, projects: [...state.projects, action.payload] };
      break;
    case 'UPDATE_PROJECT':
      next = { ...state, projects: state.projects.map((project) => (project.id === action.payload.id ? { ...project, ...action.payload.patch } : project)) };
      break;
    case 'DELETE_PROJECT':
      next = {
        ...state,
        projects: state.projects.map((project) => (project.id === action.payload.id ? { ...project, deleted: true, updatedAt: Date.now() } : project))
      };
      break;
    case 'ADD_MILESTONE':
      next = { ...state, milestones: [...state.milestones, action.payload] };
      break;
    case 'UPDATE_MILESTONE':
      next = { ...state, milestones: state.milestones.map((milestone) => (milestone.id === action.payload.id ? { ...milestone, ...action.payload.patch } : milestone)) };
      break;
    case 'DELETE_MILESTONE':
      next = {
        ...state,
        milestones: state.milestones.map((milestone) => (milestone.id === action.payload.id ? { ...milestone, deleted: true, updatedAt: Date.now() } : milestone))
      };
      break;
    case 'ADD_LOG':
      next = { ...state, logs: [...state.logs, action.payload] };
      break;
    default:
      return state;
  }
  return { ...next, projects: refreshAutoProgress(next.projects, next.milestones) };
}

export function ProjectProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, dispatch] = useReducer(reduceState, { ...EMPTY, isInitialized: false });
  const deviceId = useRef('local');

  useEffect(() => {
    let alive = true;
    Promise.all([window.electronAPI.store.get('projects'), window.electronAPI.sync.deviceInfo()])
      .then(([saved, info]) => {
        if (!alive) return;
        if (info?.deviceId) deviceId.current = info.deviceId;
        const payload = saved && typeof saved === 'object' ? (saved as Partial<ProjectPayload>) : EMPTY;
        dispatch({
          type: 'SET_ALL',
          payload: {
            projects: Array.isArray(payload.projects) ? payload.projects : [],
            milestones: Array.isArray(payload.milestones) ? payload.milestones : [],
            logs: Array.isArray(payload.logs) ? payload.logs : []
          }
        });
      })
      .catch(() => dispatch({ type: 'SET_ALL', payload: EMPTY }));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => window.electronAPI.projects.onUpdated((value) => {
    if (!value || typeof value !== 'object') return;
    const payload = value as Partial<ProjectPayload>;
    if (Array.isArray(payload.projects) && Array.isArray(payload.milestones) && Array.isArray(payload.logs)) {
      dispatch({ type: 'SET_ALL', payload: { projects: payload.projects, milestones: payload.milestones, logs: payload.logs } });
    }
  }), []);

  useEffect(() => {
    if (!state.isInitialized) return;
    void window.electronAPI.store.set('projects', { projects: state.projects, milestones: state.milestones, logs: state.logs }).catch(() => undefined);
  }, [state.isInitialized, state.projects, state.milestones, state.logs]);

  const addProject = useCallback<ProjectContextValue['addProject']>((input) => {
    const now = Date.now();
    const order = state.projects.filter((project) => !project.deleted).reduce((max, project) => Math.max(max, project.order), -1) + 1;
    const project: Project = {
      id: newId('project'),
      name: input.name.trim(),
      summary: input.summary?.trim() || undefined,
      status: input.status ?? 'active',
      progress: 0,
      progressMode: input.progressMode ?? 'auto',
      order,
      dueAt: input.dueAt,
      createdAt: now,
      updatedAt: now,
      deviceId: deviceId.current
    };
    dispatch({ type: 'ADD_PROJECT', payload: project });
    return project.id;
  }, [state.projects]);

  const updateProject = useCallback<ProjectContextValue['updateProject']>((id, patch) => {
    dispatch({ type: 'UPDATE_PROJECT', payload: { id, patch: { ...patch, updatedAt: Date.now(), deviceId: deviceId.current } } });
  }, []);

  const deleteProject = useCallback<ProjectContextValue['deleteProject']>((id) => {
    void window.electronAPI.sou.purge(id);
    dispatch({ type: 'DELETE_PROJECT', payload: { id } });
  }, []);

  const addMilestone = useCallback<ProjectContextValue['addMilestone']>((projectId, title) => {
    const now = Date.now();
    const order = state.milestones.filter((milestone) => !milestone.deleted && milestone.projectId === projectId).reduce((max, milestone) => Math.max(max, milestone.order), -1) + 1;
    const milestone: ProjectMilestone = { id: newId('milestone'), projectId, title: title.trim(), status: 'todo', order, createdAt: now, updatedAt: now, deviceId: deviceId.current };
    dispatch({ type: 'ADD_MILESTONE', payload: milestone });
    return milestone.id;
  }, [state.milestones]);

  const updateMilestone = useCallback<ProjectContextValue['updateMilestone']>((id, patch) => dispatch({ type: 'UPDATE_MILESTONE', payload: { id, patch: { ...patch, updatedAt: Date.now(), deviceId: deviceId.current } } }), []);
  const deleteMilestone = useCallback<ProjectContextValue['deleteMilestone']>((id) => dispatch({ type: 'DELETE_MILESTONE', payload: { id } }), []);

  const addLog = useCallback<ProjectContextValue['addLog']>((projectId, text, kind = 'note') => {
    const now = Date.now();
    const log: ProjectLog = { id: newId('log'), projectId, createdAt: now, at: now, text: text.trim(), kind, source: 'user', updatedAt: now, deviceId: deviceId.current };
    dispatch({ type: 'ADD_LOG', payload: log });
    return log.id;
  }, []);

  const projects = state.projects.filter((project) => !project.deleted).sort((a, b) => a.order - b.order);
  const milestones = state.milestones.filter((milestone) => !milestone.deleted);
  const logs = state.logs.filter((log) => !log.deleted);

  return (
    <ProjectContext.Provider
      value={{
        projects,
        milestones,
        logs,
        isInitialized: state.isInitialized,
        addProject,
        updateProject,
        deleteProject,
        addMilestone,
        updateMilestone,
        deleteMilestone,
        addLog,
        projectMilestones: (projectId) => milestones.filter((milestone) => milestone.projectId === projectId).sort((a, b) => a.order - b.order),
        projectLogs: (projectId) => logs.filter((log) => log.projectId === projectId).sort((a, b) => b.at - a.at)
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects(): ProjectContextValue {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('useProjects must be used within ProjectProvider');
  return value;
}
