import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Project, ProjectLog, ProjectMilestone, ProjectPayload } from '@hengsch/shared-types';
import { mergeProjectStates, parseProjectFile, refreshAutoProgress } from '@hengsch/shared-logic';
import { useSync } from './SyncContext';
import { storage } from '../utils/asyncStorageAdapter';
import { getDeviceId } from '../utils/device';
import { fetchWithTimeout } from '../utils/syncConfig';

export type ProjectSyncState = 'OFF' | 'SYNCING' | 'SYNCED' | 'OFFLINE' | 'AUTH ERROR' | 'REMOTE ERROR';
interface ProjectContextValue {
  projects: Project[];
  milestones: ProjectMilestone[];
  logs: ProjectLog[];
  isInitialized: boolean;
  syncState: ProjectSyncState;
  syncError?: string;
  runProjectSync: () => void;
  addProject: (name: string, summary?: string) => void;
  updateProject: (id: string, patch: Partial<Project>) => void;
  addMilestone: (projectId: string, title: string) => void;
  updateMilestone: (id: string, status: ProjectMilestone['status']) => void;
  addLog: (projectId: string, text: string) => void;
}

const EMPTY: ProjectPayload = { projects: [], milestones: [], logs: [] };
const ProjectContext = createContext<ProjectContextValue | undefined>(undefined);
const newId = () => `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function ProjectProvider({ children }: { children: ReactNode }): React.ReactElement {
  const { config } = useSync();
  const [payload, setPayload] = useState<ProjectPayload>(EMPTY);
  const [isInitialized, setInitialized] = useState(false);
  const [syncState, setSyncState] = useState<ProjectSyncState>('OFF');
  const [syncError, setSyncError] = useState<string>();
  const deviceIdRef = useRef('mobile');
  const latestRef = useRef(payload);
  const runningRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  latestRef.current = payload;

  useEffect(() => {
    void Promise.all([getDeviceId().catch(() => 'mobile'), storage.get<ProjectPayload>('projects')]).then(([deviceId, saved]) => {
      deviceIdRef.current = deviceId;
      if (saved && Array.isArray(saved.projects)) {
        const milestones = saved.milestones ?? [];
        setPayload({ projects: refreshAutoProgress(saved.projects, milestones), milestones, logs: saved.logs ?? [] });
      }
      setInitialized(true);
    });
  }, []);

  useEffect(() => {
    if (isInitialized) void storage.set('projects', payload).catch(() => undefined);
  }, [payload, isInitialized]);

  const runProjectSync = useCallback(async () => {
    const cfg = config;
    if (runningRef.current || !isInitialized) return;
    if (!cfg?.enabled || !cfg.serverUrl || !cfg.token) { setSyncState('OFF'); return; }
    runningRef.current = true;
    setSyncState('SYNCING'); setSyncError(undefined);
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const get = await fetchWithTimeout(`${cfg.serverUrl}/projects`, { headers: { Authorization: `Bearer ${cfg.token}` } });
        if (get.status === 401) throw new Error('Token 不正确（401）');
        if (!get.ok) throw new Error(`/projects GET 返回 ${get.status}`);
        const remote = await get.json() as { etag: string | null; state: string | null };
        const remoteFile = remote.state ? parseProjectFile(remote.state) : { version: 1 as const, ...EMPTY };
        if (!remoteFile) { setSyncState('REMOTE ERROR'); setSyncError('远端 projects.json 损坏'); return; }
        const merged = mergeProjectStates(latestRef.current, remoteFile, Date.now());
        const put = await fetchWithTimeout(`${cfg.serverUrl}/projects?etag=${encodeURIComponent(remote.etag ?? '')}`, {
          method: 'PUT', headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, ...merged, writer: { deviceId: deviceIdRef.current, at: Date.now() } })
        });
        if (put.status === 401) throw new Error('Token 不正确（401）');
        if (put.status === 409 && attempt < 2) continue;
        if (put.status === 409) throw new Error('项目同步发生冲突，请稍后重试');
        if (!put.ok) throw new Error(`/projects PUT 返回 ${put.status}`);
        setPayload(merged); setSyncState('SYNCED'); return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSyncState(message.includes('401') ? 'AUTH ERROR' : 'OFFLINE'); setSyncError(message);
    } finally {
      runningRef.current = false;
    }
  }, [config, isInitialized]);

  useEffect(() => {
    if (!isInitialized || !config?.enabled) return undefined;
    void runProjectSync();
    timerRef.current = setInterval(() => void runProjectSync(), 60_000);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [config, isInitialized, runProjectSync]);

  const addProject = useCallback((name: string, summary?: string) => {
    const now = Date.now();
    setPayload((current) => ({ ...current, projects: [...current.projects, { id: newId(), name: name.trim(), summary: summary?.trim() || undefined, status: 'active', progress: 0, progressMode: 'auto', order: current.projects.length, createdAt: now, updatedAt: now, deviceId: deviceIdRef.current }] }));
  }, []);
  const updateProject = useCallback((id: string, patch: Partial<Project>) => setPayload((current) => ({ ...current, projects: current.projects.map((item) => item.id === id ? { ...item, ...patch, updatedAt: Date.now(), deviceId: deviceIdRef.current } : item) })), []);
  const addMilestone = useCallback((projectId: string, title: string) => setPayload((current) => {
    const milestones = [...current.milestones, { id: newId(), projectId, title: title.trim(), status: 'todo' as const, order: current.milestones.filter((m) => m.projectId === projectId).length, createdAt: Date.now(), updatedAt: Date.now(), deviceId: deviceIdRef.current }];
    return { ...current, projects: refreshAutoProgress(current.projects, milestones), milestones };
  }), []);
  const updateMilestone = useCallback((id: string, status: ProjectMilestone['status']) => setPayload((current) => {
    const milestones = current.milestones.map((item) => item.id === id ? { ...item, status, doneAt: status === 'done' ? Date.now() : undefined, updatedAt: Date.now(), deviceId: deviceIdRef.current } : item);
    return { ...current, projects: refreshAutoProgress(current.projects, milestones), milestones };
  }), []);
  const addLog = useCallback((projectId: string, text: string) => setPayload((current) => ({ ...current, logs: [...current.logs, { id: newId(), projectId, text: text.trim(), kind: 'note', source: 'user', at: Date.now(), createdAt: Date.now(), updatedAt: Date.now(), deviceId: deviceIdRef.current }] })), []);

  const projects = payload.projects.filter((item) => !item.deleted && item.status !== 'archived').sort((a, b) => a.order - b.order);
  return <ProjectContext.Provider value={{ projects, milestones: payload.milestones.filter((item) => !item.deleted), logs: payload.logs.filter((item) => !item.deleted), isInitialized, syncState, syncError, runProjectSync, addProject, updateProject, addMilestone, updateMilestone, addLog }}>{children}</ProjectContext.Provider>;
}

export function useProjects(): ProjectContextValue {
  const value = useContext(ProjectContext);
  if (!value) throw new Error('useProjects must be used within ProjectProvider');
  return value;
}
