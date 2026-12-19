import { createContext, useCallback, useContext, useEffect, useReducer, useRef, type ReactNode } from 'react';
import type {
  Project,
  ProjectLog,
  ProjectMilestone,
  ProjectPayload,
  ProjectProgressMode,
  ProjectStatus
} from '../types';
import { applyProjectActions, mergeProjectStates, refreshAutoProgress } from '@hengsch/shared-logic';
import { storage } from '../utils/localStorageAdapter';
import { getDeviceId } from '../utils/device';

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

interface ProjectContextType {
  projects: Project[];
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
  /** 含墓碑，用于同步 */
  all: ProjectPayload;
  isInitialized: boolean;
  applySyncedProjects: (payload: ProjectPayload) => void;
  addProject: (input: { name: string; summary?: string; status?: ProjectStatus; progressMode?: ProjectProgressMode; dueAt?: number }) => string;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  addMilestone: (projectId: string, input: { title: string; status?: ProjectMilestone['status']; dueAt?: number; weight?: number }) => string;
  updateMilestone: (id: string, patch: Partial<ProjectMilestone>) => void;
  deleteMilestone: (id: string) => void;
  addLog: (projectId: string, text: string, kind?: ProjectLog['kind']) => string;
  applyAiActions: (actions: Parameters<typeof applyProjectActions>[1]) => void;
  projectMilestones: (projectId: string) => ProjectMilestone[];
  projectLogs: (projectId: string) => ProjectLog[];
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

const EMPTY: ProjectPayload = { projects: [], milestones: [], logs: [] };

function reduceChange(state: ProjectState, action: ProjectAction): ProjectState {
  switch (action.type) {
    case 'SET_ALL':
      return { ...state, ...action.payload, isInitialized: true };
    case 'ADD_PROJECT':
      return { ...state, projects: [...state.projects, action.payload] };
    case 'UPDATE_PROJECT':
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === action.payload.id ? { ...p, ...action.payload.patch } : p))
      };
    case 'DELETE_PROJECT':
      return { ...state, projects: state.projects.map((p) => (p.id === action.payload.id ? { ...p, deleted: true } : p)) };
    case 'ADD_MILESTONE':
      return { ...state, milestones: [...state.milestones, action.payload] };
    case 'UPDATE_MILESTONE':
      return {
        ...state,
        milestones: state.milestones.map((m) => (m.id === action.payload.id ? { ...m, ...action.payload.patch } : m))
      };
    case 'DELETE_MILESTONE':
      return { ...state, milestones: state.milestones.map((m) => (m.id === action.payload.id ? { ...m, deleted: true } : m)) };
    case 'ADD_LOG':
      return { ...state, logs: [...state.logs, action.payload] };
    default:
      return state;
  }
}

// 让卡片、离线缓存和发送给 AI 的快照使用同一次折算结果。
function reducer(state: ProjectState, action: ProjectAction): ProjectState {
  const next = reduceChange(state, action);
  if (next.projects === state.projects && next.milestones === state.milestones) return next;
  return { ...next, projects: refreshAutoProgress(next.projects, next.milestones) };
}

function newId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function ProjectProvider({ children }: { children: ReactNode }): JSX.Element {
  const [state, dispatch] = useReducer(reducer, { ...EMPTY, isInitialized: false });
  const deviceIdRef = useRef('local');

  useEffect(() => {
    (async () => {
      try {
        deviceIdRef.current = await getDeviceId();
      } catch (error) {
        console.error('Failed to get deviceId:', error);
      }
      try {
        const saved = await storage.get<ProjectPayload>('projects');
        if (saved && Array.isArray(saved.projects)) {
          dispatch({
            type: 'SET_ALL',
            payload: {
              projects: saved.projects,
              milestones: Array.isArray(saved.milestones) ? saved.milestones : [],
              logs: Array.isArray(saved.logs) ? saved.logs : []
            }
          });
        } else {
          dispatch({ type: 'SET_ALL', payload: EMPTY });
        }
      } catch (error) {
        console.error('Failed to load projects:', error);
        dispatch({ type: 'SET_ALL', payload: EMPTY });
      }
    })();
  }, []);

  useEffect(() => {
    if (!state.isInitialized) return;
    storage
      .set('projects', { projects: state.projects, milestones: state.milestones, logs: state.logs })
      .catch((error) => console.error('Failed to save projects:', error));
  }, [state.projects, state.milestones, state.logs, state.isInitialized]);

  const addProject = useCallback<ProjectContextType['addProject']>((input) => {
    const now = Date.now();
    const order = state.projects.filter((p) => !p.deleted).reduce((max, p) => Math.max(max, p.order), -1) + 1;
    const project: Project = {
      id: newId(),
      name: input.name.trim(),
      summary: input.summary?.trim() || undefined,
      status: input.status ?? 'active',
      progress: 0,
      progressMode: input.progressMode ?? 'auto',
      order,
      dueAt: input.dueAt,
      createdAt: now,
      updatedAt: now,
      deviceId: deviceIdRef.current
    };
    dispatch({ type: 'ADD_PROJECT', payload: project });
    return project.id;
  }, [state.projects]);

  const updateProject = useCallback<ProjectContextType['updateProject']>((id, patch) => {
    dispatch({
      type: 'UPDATE_PROJECT',
      payload: { id, patch: { ...patch, updatedAt: Math.max(Date.now(), (patch.updatedAt ?? 0) + 1), deviceId: deviceIdRef.current } }
    });
  }, []);

  const deleteProject = useCallback<ProjectContextType['deleteProject']>((id) => {
    const now = Date.now();
    dispatch({ type: 'UPDATE_PROJECT', payload: { id, patch: { deleted: true, updatedAt: now, deviceId: deviceIdRef.current } } });
  }, []);

  const addMilestone = useCallback<ProjectContextType['addMilestone']>((projectId, input) => {
    const now = Date.now();
    const order = state.milestones.filter((m) => !m.deleted && m.projectId === projectId).reduce((max, m) => Math.max(max, m.order), -1) + 1;
    const milestone: ProjectMilestone = {
      id: newId(),
      projectId,
      title: input.title.trim(),
      status: input.status ?? 'todo',
      dueAt: input.dueAt,
      weight: input.weight,
      order,
      createdAt: now,
      updatedAt: now,
      deviceId: deviceIdRef.current
    };
    dispatch({ type: 'ADD_MILESTONE', payload: milestone });
    return milestone.id;
  }, [state.milestones]);

  const updateMilestone = useCallback<ProjectContextType['updateMilestone']>((id, patch) => {
    const now = Date.now();
    dispatch({
      type: 'UPDATE_MILESTONE',
      payload: {
        id,
        patch: {
          ...patch,
          ...(patch.status ? { doneAt: patch.status === 'done' ? now : undefined } : {}),
          updatedAt: now,
          deviceId: deviceIdRef.current
        }
      }
    });
  }, []);

  const deleteMilestone = useCallback<ProjectContextType['deleteMilestone']>((id) => {
    dispatch({ type: 'UPDATE_MILESTONE', payload: { id, patch: { deleted: true, updatedAt: Date.now(), deviceId: deviceIdRef.current } } });
  }, []);

  const addLog = useCallback<ProjectContextType['addLog']>((projectId, text, kind = 'note') => {
    const now = Date.now();
    const id = newId();
    dispatch({
      type: 'ADD_LOG',
      payload: {
        id,
        projectId,
        text: text.trim(),
        kind,
        source: 'user',
        at: now,
        createdAt: now,
        updatedAt: now,
        deviceId: deviceIdRef.current
      }
    });
    return id;
  }, []);

  const applySyncedProjects = useCallback<ProjectContextType['applySyncedProjects']>((payload) => {
    dispatch({ type: 'SET_ALL', payload });
  }, []);

  const applyAiActions = useCallback<ProjectContextType['applyAiActions']>((actions) => {
    const next = applyProjectActions(
      { projects: state.projects, milestones: state.milestones, logs: state.logs },
      actions,
      { now: Date.now(), deviceId: deviceIdRef.current, newId }
    );
    dispatch({ type: 'SET_ALL', payload: next });
  }, [state.projects, state.milestones, state.logs]);

  const visibleProjects = state.projects.filter((p) => !p.deleted).sort((a, b) => a.order - b.order);
  const visibleMilestones = state.milestones.filter((m) => !m.deleted);
  const visibleLogs = state.logs.filter((l) => !l.deleted);

  return (
    <ProjectContext.Provider
      value={{
        projects: visibleProjects,
        milestones: visibleMilestones,
        logs: visibleLogs,
        all: { projects: state.projects, milestones: state.milestones, logs: state.logs },
        isInitialized: state.isInitialized,
        applySyncedProjects,
        addProject,
        updateProject,
        deleteProject,
        addMilestone,
        updateMilestone,
        deleteMilestone,
        addLog,
        applyAiActions,
        projectMilestones: (projectId) => visibleMilestones.filter((m) => m.projectId === projectId).sort((a, b) => a.order - b.order),
        projectLogs: (projectId) => visibleLogs.filter((l) => l.projectId === projectId).sort((a, b) => b.at - a.at)
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects(): ProjectContextType {
  const context = useContext(ProjectContext);
  if (context === undefined) throw new Error('useProjects must be used within a ProjectProvider');
  return context;
}

export { mergeProjectStates };
