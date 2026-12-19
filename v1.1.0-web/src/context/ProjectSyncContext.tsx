import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AiProjectAction, ProjectPayload } from '../types';
import { applyProjectActions, buildProjectSnapshot, mergeProjectStates, parseProjectFile } from '@hengsch/shared-logic';
import { useProjects } from './ProjectContext';
import { useSync } from './SyncContext';
import { fetchWithTimeout, type WebSyncConfig } from '../utils/syncConfig';

const FIRST_RUN_DELAY_MS = 6_000;
const BASE_INTERVAL_MS = 60_000;
const OFFLINE_BACKOFF0_MS = 5_000;
const PUT_ATTEMPTS = 3;
const AI_TIMEOUT_MS = 60_000;

type ProjectSyncState = 'OFF' | 'SYNCING' | 'SYNCED' | 'OFFLINE' | 'AUTH ERROR' | 'REMOTE ERROR';

interface ProjectSyncStatus {
  state: ProjectSyncState;
  at: number;
  error?: string;
}

interface AiReply {
  reply: string;
  actions: AiProjectAction[];
}

interface ProjectSyncContextType {
  status: ProjectSyncStatus;
  runNow: () => void;
  aiAvailable: boolean;
  askAi: (messages: Array<{ role: 'user' | 'assistant'; content: string }>, signal: AbortSignal) => Promise<AiReply>;
}

const ProjectSyncContext = createContext<ProjectSyncContextType | undefined>(undefined);

class AuthError extends Error {}

async function httpGet(cfg: WebSyncConfig): Promise<{ etag: string | null; state: string | null }> {
  const res = await fetchWithTimeout(`${cfg.serverUrl}/projects`, {
    headers: { Authorization: `Bearer ${cfg.token}` }
  });
  if (res.status === 401) throw new AuthError('Token 不正确（401）');
  if (!res.ok) throw new Error(`/projects GET 返回 ${res.status}`);
  return res.json();
}

async function httpPut(cfg: WebSyncConfig, etag: string | null, payload: ProjectPayload): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${cfg.serverUrl}/projects?etag=${etag ?? ''}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ version: 1, ...payload })
  });
  if (res.status === 401) throw new AuthError('Token 不正确（401）');
  if (res.status === 409) return { ok: false };
  if (!res.ok) throw new Error(`/projects PUT 返回 ${res.status}`);
  return { ok: true };
}

export function ProjectSyncProvider({ children }: { children: ReactNode }): JSX.Element {
  const { all, isInitialized, applySyncedProjects } = useProjects();
  const { config } = useSync();
  const [status, setStatus] = useState<ProjectSyncStatus>({ state: 'OFF', at: 0 });
  const [aiAvailable] = useState(true);
  const runNowRef = useRef<(() => void) | null>(null);
  const latestRef = useRef(all);

  useLayoutEffect(() => {
    latestRef.current = all;
  }, [all]);

  // 运行锁、退避和定时器都只属于本轮配置。切换服务或卸载后忽略在途响应。
  useLayoutEffect(() => {
    setStatus({ state: 'OFF', at: 0 });
    if (!isInitialized || !config?.enabled || !config.serverUrl || !config.token) return;
    let disposed = false;
    let running = false;
    let offlineStreak = 0;
    let timer: ReturnType<typeof setTimeout>;

    const runCycle = async () => {
      if (running || disposed) return;
      running = true;
      clearTimeout(timer);
      setStatus({ state: 'SYNCING', at: Date.now() });
      let delay = BASE_INTERVAL_MS;
      try {
        // 同时首次建档也可能收到 409，每次都要重新读取并合并。
        for (let attempt = 0; attempt < PUT_ATTEMPTS; attempt++) {
          if (attempt > 0) {
            await new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 500 * attempt);
            });
            if (disposed) return;
          }
          const remote = await httpGet(config);
          if (disposed) return;
          const remoteFile = remote.state === null ? {} : parseProjectFile(remote.state);
          if (!remoteFile) {
            setStatus({ state: 'REMOTE ERROR', at: Date.now(), error: '远端 projects.json 损坏，本次不写回' });
            return;
          }
          const merged = mergeProjectStates(latestRef.current, remoteFile, Date.now());
          const put = await httpPut(config, remote.etag, merged);
          if (disposed) return;
          if (!put.ok) continue;
          applySyncedProjects(mergeProjectStates(merged, latestRef.current, Date.now()));
          offlineStreak = 0;
          setStatus({ state: 'SYNCED', at: Date.now() });
          return;
        }
        setStatus({ state: 'REMOTE ERROR', at: Date.now(), error: '写入冲突重试耗尽' });
      } catch (error) {
        if (disposed) return;
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof AuthError) {
          setStatus({ state: 'AUTH ERROR', at: Date.now(), error: message });
        } else {
          setStatus({ state: 'OFFLINE', at: Date.now(), error: message });
          offlineStreak = Math.min(offlineStreak + 1, 6);
          delay = Math.min(OFFLINE_BACKOFF0_MS * 2 ** offlineStreak, BASE_INTERVAL_MS);
        }
      } finally {
        running = false;
        if (!disposed) timer = setTimeout(runCycle, delay);
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') void runCycle();
    };
    runNowRef.current = () => void runCycle();
    timer = setTimeout(runCycle, FIRST_RUN_DELAY_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      runNowRef.current = null;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [config, isInitialized, applySyncedProjects]);

  const askAi = useCallback<ProjectSyncContextType['askAi']>(
    async (messages, signal) => {
      if (!config || !config.enabled) throw new Error('请先在同步设置里启用服务器');
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
      try {
        const res = await fetch(`${config.serverUrl}/ai/projects`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages,
            snapshot: buildProjectSnapshot(all)
          }),
          signal: controller.signal
        });
        const data = (await res.json().catch(() => ({}))) as { reply?: string; actions?: AiProjectAction[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || `AI 接口返回 ${res.status}`);
        }
        if (typeof data.reply !== 'string' || !Array.isArray(data.actions)) throw new Error('AI 返回格式有误');
        if (data.actions.length) {
          // 先用同一套规则在快照上校验字段，丢弃计算结果。用户确认时再根据最新状态执行。
          let id = 0;
          applyProjectActions(all, data.actions, { now: Date.now(), deviceId: 'preview', newId: () => `preview-${++id}` });
        }
        return { reply: data.reply, actions: data.actions };
      } catch (error) {
        if (!signal.aborted && error instanceof Error && error.name === 'AbortError') throw new Error('AI 请求超时（60 秒）');
        throw error;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
    },
    [config, all]
  );

  return (
    <ProjectSyncContext.Provider value={{ status, runNow: () => runNowRef.current?.(), aiAvailable, askAi }}>
      {children}
    </ProjectSyncContext.Provider>
  );
}

export function useProjectSync(): ProjectSyncContextType {
  const context = useContext(ProjectSyncContext);
  if (context === undefined) throw new Error('useProjectSync must be used within a ProjectSyncProvider');
  return context;
}
