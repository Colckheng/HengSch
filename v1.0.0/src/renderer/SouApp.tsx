import { useEffect, useMemo, useRef, useState } from 'react';

interface SouMessage { role: 'user' | 'assistant' | 'system'; content: string; createdAt?: number }
interface SouSnapshotProject { id: string; name: string; status: string; progress: number; summary?: string }
interface SouProposal { id: string; actions: unknown[]; snapshotUpdatedAt: number; projectIds?: string[]; snapshot?: { projects?: SouSnapshotProject[] }; createdAt: number; status: 'pending' | 'applied' | 'stale' | 'reverted' | 'undo_failed'; undoId?: string; result?: string; question?: string }
interface SouSession { projectId: string; messages: SouMessage[]; draft: string; pendingProposals: SouProposal[]; scopeProjectIds: string[]; unread: number; updatedAt: number }
interface ProjectChoice { id: string; name: string; status: string; progress: number }
interface ProjectAiResult { reply: string; actions: unknown[]; snapshotUpdatedAt: number; error?: string }
interface SouProjectsPayload { projects?: Array<{ id: string; name?: string; status?: string; deleted?: boolean }>; milestones?: Array<{ id: string; projectId: string; deleted?: boolean }> }

declare global {
  interface Window {
    souAPI: {
      close: () => Promise<boolean>;
      getProjectId: () => string;
      getContext: () => Promise<{ projectId: string }>;
      getProjects: () => Promise<ProjectChoice[]>;
      getSession: (projectId: string) => Promise<unknown>;
      saveSession: (projectId: string, session: unknown) => Promise<boolean>;
      chat: (payload: unknown) => Promise<ProjectAiResult>;
      stop: (requestId: string) => Promise<boolean>;
      applyProposal: (payload: unknown) => Promise<{ ok: boolean; undoId?: string; error?: string; applied?: number }>;
      undoProposal: (undoId: string) => Promise<{ ok: boolean; error?: string }>;
      viewProject: (projectId: string) => Promise<boolean>;
      onProject: (cb: (projectId: string) => void) => () => void;
      onProjectsUpdated: (cb: (payload: unknown) => void) => () => void;
    };
  }
}

const EMPTY_SESSION = (projectId: string): SouSession => ({ projectId, messages: [], draft: '', pendingProposals: [], scopeProjectIds: [projectId], unread: 0, updatedAt: 0 });

function normalizeSession(value: unknown, projectId: string): SouSession {
  if (!value || typeof value !== 'object') return EMPTY_SESSION(projectId);
  const input = value as Partial<SouSession>;
  return {
    projectId,
    messages: Array.isArray(input.messages)
      ? input.messages.filter((message): message is SouMessage => Boolean(message) && typeof message === 'object' && ['user', 'assistant', 'system'].includes((message as SouMessage).role) && typeof (message as SouMessage).content === 'string').slice(-40)
      : [],
    draft: typeof input.draft === 'string' ? input.draft.slice(0, 8000) : '',
    pendingProposals: Array.isArray(input.pendingProposals) ? input.pendingProposals.filter(Boolean).slice(-20) as SouProposal[] : [],
    scopeProjectIds: Array.isArray(input.scopeProjectIds) && input.scopeProjectIds.length ? input.scopeProjectIds.filter((id): id is string => typeof id === 'string').slice(0, 6) : [projectId],
    unread: typeof input.unread === 'number' ? Math.max(0, Math.min(99, Math.floor(input.unread))) : 0,
    updatedAt: typeof input.updatedAt === 'number' ? input.updatedAt : 0
  };
}

function formatDateTime(value?: number): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未知时间';
}

function proposalTouchesBlockedProject(proposal: SouProposal, currentProjectId: string, payload: SouProjectsPayload): boolean {
  const ids = new Set<string>([currentProjectId]);
  for (const action of proposal.actions) {
    if (!action || typeof action !== 'object') continue;
    const candidate = action as { projectId?: unknown; milestoneId?: unknown };
    if (typeof candidate.projectId === 'string') ids.add(candidate.projectId);
    if (typeof candidate.milestoneId === 'string') {
      const milestone = payload.milestones?.find((item) => item.id === candidate.milestoneId);
      if (milestone) ids.add(milestone.projectId);
    }
  }
  return [...ids].some((id) => {
    const project = payload.projects?.find((item) => item.id === id);
    return !project || project.deleted === true || project.status === 'archived';
  });
}

export function SouApp(): JSX.Element {
  const [projectId, setProjectId] = useState(() => window.souAPI.getProjectId());
  const [session, setSession] = useState<SouSession>(() => EMPTY_SESSION(projectId));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [projectChoices, setProjectChoices] = useState<ProjectChoice[]>([]);
  const [scopeSearch, setScopeSearch] = useState('');
  const [scopeOpen, setScopeOpen] = useState(false);
  const [selectedActions, setSelectedActions] = useState<Record<string, number[]>>({});
  const [retryQuestion, setRetryQuestion] = useState('');
  const [generating, setGenerating] = useState<Record<string, boolean>>({});
  const scopeRef = useRef<HTMLElement>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRequestIds = useRef<Record<string, string>>({});
  const currentProjectRef = useRef(projectId);
  const sessionRef = useRef(session);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const persist = (next: SouSession, id = projectId, immediate = false) => {
    sessionRef.current = next;
    setSession(next);
    const save = () => void window.souAPI.saveSession(id, next).catch(() => setNotice('会话保存失败，当前内容仍保留在窗口内'));
    if (immediate) save();
    else {
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(save, 300);
    }
  };

  const load = (id: string) => {
    if (!id) return;
    setLoading(true);
    void window.souAPI.getSession(id).then((value) => {
      const next = normalizeSession(value, id);
      sessionRef.current = next;
      setSession(next);
      setLoadError(false);
      setLoading(false);
    }).catch(() => {
      setSession((current) => current.projectId === id ? current : EMPTY_SESSION(id));
      setLoadError(true);
      setNotice('会话恢复失败，草稿未被覆盖');
      setLoading(false);
    });
  };

  const loadProjects = () => void window.souAPI.getProjects().then(setProjectChoices).catch(() => setProjectChoices([]));

  useEffect(() => {
    currentProjectRef.current = projectId;
  }, [projectId]);

  useEffect(() => {
    void window.souAPI.getContext().then((context) => {
      const id = context?.projectId || projectId;
      setProjectId(id);
      load(id);
      loadProjects();
    }).catch(() => load(projectId));
    return window.souAPI.onProject((id) => {
      setProjectId(id);
      load(id);
      loadProjects();
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!scopeOpen) return undefined;
    const closeOnOutside = (event: MouseEvent) => {
      if (scopeRef.current && !scopeRef.current.contains(event.target as Node)) setScopeOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setScopeOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [scopeOpen]);

  useEffect(() => window.souAPI.onProjectsUpdated((value) => {
    const payload = value && typeof value === 'object' ? value as SouProjectsPayload : {};
    loadProjects();
    const current = sessionRef.current;
    const nextProposals = current.pendingProposals.map((proposal) => proposal.status === 'pending' && proposalTouchesBlockedProject(proposal, current.projectId, payload)
      ? { ...proposal, status: 'stale' as const, result: '项目已删除或归档，提案已失效，请恢复项目或重新发送' }
      : proposal);
    if (nextProposals.every((proposal, index) => proposal === current.pendingProposals[index])) return;
    const next = { ...current, pendingProposals: nextProposals, updatedAt: Date.now() };
    sessionRef.current = next;
    setSession(next);
    void window.souAPI.saveSession(current.projectId, next).catch(() => setNotice('提案状态保存失败，当前结果仍保留在窗口内'));
    setNotice('项目状态已变化，相关提案已置灰，请重新发送');
  }), []);

  const title = useMemo(() => projectId ? `项目 · ${projectId}` : '项目小SOU', [projectId]);
  const isGenerating = Boolean(generating[projectId]);
  const selectedScope = session.scopeProjectIds.includes(projectId) ? session.scopeProjectIds : [projectId, ...session.scopeProjectIds].slice(0, 6);
  const scopeLabel = selectedScope.length > 1 ? `参考 ${selectedScope.length - 1} 个项目` : '仅当前项目';
  const filteredChoices = projectChoices.filter((project) => project.name.toLowerCase().includes(scopeSearch.trim().toLowerCase()));
  const pending = session.pendingProposals.filter((proposal) => proposal.status === 'pending');
  const history = session.pendingProposals.filter((proposal) => proposal.status !== 'pending');

  const send = (overrideQuestion?: string) => {
    const content = (overrideQuestion ?? session.draft).trim();
    if (!content || busy || generating[projectId]) return;
    const nextMessages = [...session.messages, { role: 'user' as const, content, createdAt: Date.now() }];
    const nextSession = { ...session, messages: nextMessages, draft: '' };
    persist(nextSession, projectId, true);
    setRetryQuestion('');
    setNotice('小SOU 正在读取当前项目快照…');
    const requestProjectId = projectId;
    const requestId = crypto.randomUUID();
    activeRequestIds.current[requestProjectId] = requestId;
    setGenerating((current) => ({ ...current, [requestProjectId]: true }));
    void window.souAPI.chat({ requestId, projectId: requestProjectId, projectIds: selectedScope, question: content, messages: nextMessages }).then(async (result) => {
      const latest = normalizeSession(await window.souAPI.getSession(requestProjectId), requestProjectId);
      if (currentProjectRef.current === requestProjectId) {
        sessionRef.current = latest;
        setSession(latest);
        const proposal = latest.pendingProposals.find((item) => item.status === 'pending' && !selectedActions[item.id]);
        if (proposal) setSelectedActions((current) => ({ ...current, [proposal.id]: proposal.actions.map((_, index) => index) }));
        setNotice(proposal ? '已生成待确认提案，确认后才会写入项目。' : result.error ? '本轮未写入项目数据。' : '本轮为只读答复。');
      if (result.error) setRetryQuestion(content);
      }
    }).catch((error) => {
      if (currentProjectRef.current === requestProjectId) {
        persist({ ...nextSession, messages: [...nextMessages, { role: 'assistant', content: `项目 AI 请求失败：${error instanceof Error ? error.message : String(error)}` }] }, requestProjectId, true);
        setNotice('请求失败，原问题和草稿已保留');
        setRetryQuestion(content);
      }
    }).finally(() => {
      if (activeRequestIds.current[requestProjectId] === requestId) delete activeRequestIds.current[requestProjectId];
      setGenerating((current) => {
        const next = { ...current };
        delete next[requestProjectId];
        return next;
      });
    });
  };

  const stop = () => {
    const requestId = activeRequestIds.current[projectId];
    if (!requestId) return;
    void window.souAPI.stop(requestId).then(() => setNotice('已停止生成，已生成内容仍保留在会话中。')).catch(() => setNotice('停止请求失败，请稍后重试'));
  };

  const apply = (proposal: SouProposal) => {
    if (proposal.status !== 'pending') return;
    const indexes = selectedActions[proposal.id] ?? proposal.actions.map((_, index) => index);
    const actions = indexes.map((index) => proposal.actions[index]).filter((action) => action !== undefined);
    if (!actions.length) {
      setNotice('至少选择一条提案动作');
      return;
    }
    setBusy(true);
    void window.souAPI.applyProposal({ projectId, projectIds: selectedScope, actions, snapshotUpdatedAt: proposal.snapshotUpdatedAt }).then((result) => {
      const updated = session.pendingProposals.map((item) => item.id === proposal.id ? { ...item, status: result.ok ? 'applied' as const : 'stale' as const, undoId: result.undoId, result: result.ok ? `已确认 ${result.applied ?? proposal.actions.length} 条动作` : result.error } : item);
      persist({ ...session, pendingProposals: updated }, projectId, true);
      setNotice(result.ok ? '提案已写入项目，10 分钟内可有限撤销。' : result.error || '提案未写入项目');
    }).catch((error) => setNotice(`提案应用失败：${error instanceof Error ? error.message : String(error)}。原提案仍保留。`)).finally(() => setBusy(false));
  };

  const undo = (proposal: SouProposal) => {
    if (!proposal.undoId || proposal.status !== 'applied') return;
    setBusy(true);
    void window.souAPI.undoProposal(proposal.undoId).then((result) => {
      const updated = session.pendingProposals.map((item) => item.id === proposal.id ? { ...item, status: result.ok ? 'reverted' as const : 'undo_failed' as const, result: result.ok ? '已撤销，并追加撤销记录' : `撤销失败：${result.error || '请到项目详情手动处理'}` } : item);
      persist({ ...session, pendingProposals: updated }, projectId, true);
      setNotice(result.ok ? '已撤销本组动作，原确认卡保留为只读历史。' : result.error || '撤销失败，请到项目详情手动处理');
    }).finally(() => setBusy(false));
  };

  const toggleScope = (id: string) => {
    if (id === projectId) return;
    const current = selectedScope;
    const next = current.includes(id) ? current.filter((item) => item !== id) : current.length < 6 ? [...current, id] : current;
    if (!current.includes(id) && current.length >= 6) {
      setNotice('最多选择当前项目外的 5 个参考项目');
      return;
    }
    persist({ ...session, scopeProjectIds: next }, projectId, true);
  };

  const retry = () => {
    if (!retryQuestion || busy || isGenerating) return;
    send(retryQuestion);
  };

  const retryProposal = (proposal: SouProposal) => {
    if (!proposal.question || busy || isGenerating) return;
    setRetryQuestion(proposal.question);
    send(proposal.question);
  };

  return (
    <main className="sou-window">
      <header className="sou-window-head">
        <div className="sou-window-drag"><span className="section-kicker">SOU</span><h1>小SOU</h1><p>{title}</p></div>
        <button type="button" className="sou-window-close" onClick={() => void window.souAPI.close()} aria-label="关闭小SOU">×</button>
      </header>
      <section className="sou-window-notice" aria-live="polite">{notice || '项目会话按项目分别保存。提案确认后才会写入。'}{loadError ? <button type="button" className="sou-retry" onClick={() => load(projectId)}>重新恢复</button> : null}{retryQuestion && !busy && !isGenerating ? <button type="button" className="sou-retry" onClick={retry}>重试</button> : null}</section>
      <section ref={scopeRef} className="sou-scope" aria-label="项目提问范围">
        <button type="button" className="sou-scope-toggle" onClick={() => setScopeOpen((open) => !open)}>{scopeLabel}⌄</button>
        {scopeOpen && <div className="sou-scope-popover">
          <input value={scopeSearch} onChange={(event) => setScopeSearch(event.target.value)} placeholder="搜索项目名称" aria-label="搜索参考项目" />
          <div className="sou-scope-list">{filteredChoices.map((project) => <label key={project.id} className={project.id === projectId ? 'is-current' : ''}><input type="checkbox" checked={selectedScope.includes(project.id)} disabled={project.id === projectId} onChange={() => toggleScope(project.id)} /><span>{project.name}</span><small>{project.progress}%</small></label>)}{!filteredChoices.length && <p>没有匹配项目</p>}</div>
          <small>当前项目固定在首位，最多再选 5 个项目</small>
        </div>}
      </section>
      <section className="sou-window-messages" aria-label="小SOU会话">
        {loading ? <p className="desktop-project-empty">正在恢复会话…</p> : session.messages.length ? session.messages.map((message, index) => <article className={`sou-message ${message.role}`} key={`${message.role}-${index}`}><b>{message.role === 'user' ? '你' : '小SOU'}</b><p>{message.content}</p></article>) : <p className="desktop-project-empty">先写下想了解或要更新的项目问题。</p>}
        {pending.map((proposal) => { const indexes = selectedActions[proposal.id] ?? proposal.actions.map((_, index) => index); const snapshotProjects = proposal.snapshot?.projects ?? []; const scopeCount = proposal.projectIds?.length ?? (selectedScope.length || 1); return <article className="sou-proposal" key={proposal.id}><strong>待确认提案 · {indexes.length}/{proposal.actions.length} 条动作</strong><p className="sou-proposal-meta">生成于 {formatDateTime(proposal.createdAt)} · 参考 {scopeCount} 个项目 · 资料快照 {formatDateTime(proposal.snapshotUpdatedAt)}</p><details className="sou-proposal-basis"><summary>查看生成依据</summary>{snapshotProjects.length ? <ul>{snapshotProjects.map((snapshotProject) => <li key={snapshotProject.id}><b>{snapshotProject.name}</b> · {snapshotProject.status} · {snapshotProject.progress}%{snapshotProject.summary ? ` · ${snapshotProject.summary}` : ''}</li>)}</ul> : <p>未保存可展开的项目快照。</p>}</details><ol className="sou-action-list">{proposal.actions.map((action, index) => <li key={index}><label><input type="checkbox" checked={indexes.includes(index)} onChange={() => setSelectedActions((current) => ({ ...current, [proposal.id]: indexes.includes(index) ? indexes.filter((item) => item !== index) : [...indexes, index] }))} /><span>{typeof action === 'object' && action && 'type' in action ? String((action as { type: unknown }).type) : '项目动作'}</span></label></li>)}</ol><div className="sou-proposal-actions"><button type="button" disabled={busy || !indexes.length} onClick={() => apply(proposal)}>确认应用</button><button type="button" disabled={busy} onClick={() => persist({ ...session, pendingProposals: session.pendingProposals.map((item) => item.id === proposal.id ? { ...item, status: 'stale' as const, result: '用户取消' } : item) }, projectId, true)}>取消</button></div></article>; })}
        {history.length ? <details className="sou-history"><summary>历史提案（{history.length}）</summary>{history.map((proposal) => <article className={`sou-result ${proposal.status}`} key={proposal.id}><strong>{proposal.status === 'applied' ? '已确认' : proposal.status === 'reverted' ? '已撤销' : proposal.status === 'undo_failed' ? '撤销失败' : '提案失效'}</strong><p>{proposal.result || '状态已记录。'}</p>{proposal.status === 'applied' && <div className="sou-proposal-actions"><button type="button" disabled={busy} onClick={() => undo(proposal)}>撤销</button><button type="button" onClick={() => void window.souAPI.viewProject(projectId)}>查看项目</button></div>}{proposal.status !== 'applied' && <div className="sou-proposal-actions"><button type="button" onClick={() => void window.souAPI.viewProject(projectId)}>查看项目</button>{proposal.question && <button type="button" disabled={busy || isGenerating} onClick={() => retryProposal(proposal)}>重新发送</button>}</div>}</article>)}</details> : null}
      </section>
      <form className="sou-window-input" onSubmit={(event) => { event.preventDefault(); send(); }}>
        <textarea value={session.draft} onChange={(event) => persist({ ...session, draft: event.target.value.slice(0, 8000) })} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} placeholder="输入项目问题，回车发送" rows={3} aria-label="小SOU输入" disabled={busy || isGenerating} />
        {isGenerating ? <button type="button" onClick={stop}>停止</button> : <button type="submit" disabled={busy || !session.draft.trim()}>发送</button>}
      </form>
    </main>
  );
}
