import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { AiProjectAction } from '../types';
import { useProjects } from '../context/ProjectContext';
import { useProjectSync } from '../context/ProjectSyncContext';
import { describeChange } from '../utils/projectLabels';
import { IconClose, IconSpark } from './Icons';

interface ProjectAiPanelProps {
  isOpen: boolean;
  appRef: RefObject<HTMLDivElement>;
  onClose: () => void;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

function focusPanel(panel: HTMLElement, mobile: boolean) {
  // 窄屏先聚焦关闭按钮，避免打开抽屉就唤起软键盘。
  panel.querySelector<HTMLElement>(mobile ? 'button' : 'input')?.focus({ preventScroll: true });
}

const ACTION_LABEL: Record<AiProjectAction['type'], string> = {
  'project.create': '新建项目',
  'project.update': '修改项目',
  'project.delete': '删除项目',
  'milestone.add': '新增里程碑',
  'milestone.update': '更新里程碑',
  'milestone.delete': '删除里程碑',
  'log.add': '追加日志',
  'progress.set': '设置进度'
};

export function ProjectAiPanel({ isOpen, appRef, onClose }: ProjectAiPanelProps): JSX.Element {
  const panelRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastMessage = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const request = useRef<AbortController | null>(null);
  const { projects, milestones, applyAiActions } = useProjects();
  const { askAi } = useProjectSync();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<{ reply: string; actions: AiProjectAction[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const panel = panelRef.current!;
    const app = appRef.current!;
    panel.inert = !isOpen;
    if (!isOpen) {
      if (panel.contains(document.activeElement) || document.activeElement === document.body) {
        returnFocus.current?.focus({ preventScroll: true });
      }
      returnFocus.current = null;
      return;
    }

    // 关闭时保留最后一帧供淡出。重新展开时沿用原有的新会话语义。
    returnFocus.current = app.querySelector<HTMLElement>('.foot-ai');
    setMessages([]);
    setInput('');
    setPending(null);
    setBusy(false);
    setError('');
    followLatest.current = true;
    const mobile = window.matchMedia('(max-width: 640px)');
    const syncFocus = () => {
      app.inert = mobile.matches;
      if (mobile.matches || !panel.contains(document.activeElement)) {
        focusPanel(panel, mobile.matches);
      }
    };
    syncFocus();
    mobile.addEventListener('change', syncFocus);
    return () => {
      mobile.removeEventListener('change', syncFocus);
      request.current?.abort();
      request.current = null;
      app.inert = false;
    };
  }, [isOpen, appRef]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!isOpen || !body || !followLatest.current) return;
    // 长提案从回复开头读起，避免滚动越过变更直接落在确认按钮。
    const reply = pending && !error ? lastMessage.current : null;
    body.scrollTop = reply ? reply.offsetTop - parseFloat(getComputedStyle(body).paddingTop) : body.scrollHeight;
  }, [isOpen, messages, busy, pending, error]);

  const restorePanelFocus = () => {
    if (panelRef.current) focusPanel(panelRef.current, window.matchMedia('(max-width: 640px)').matches);
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy || pending || !isOpen) return;
    if (document.activeElement instanceof HTMLButtonElement) restorePanelFocus();
    const controller = new AbortController();
    request.current = controller;
    followLatest.current = true;
    const next = [...messages, { role: 'user' as const, content: text }];
    setMessages(next);
    setInput('');
    setBusy(true);
    setError('');
    try {
      const result = await askAi(next, controller.signal);
      if (controller.signal.aborted) return;
      setMessages([...next, { role: 'assistant', content: result.reply }]);
      setPending(result.actions.length ? result : null);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };

  const confirm = () => {
    if (!pending) return;
    followLatest.current = true;
    try {
      applyAiActions(pending.actions);
      restorePanelFocus();
      setMessages((prev) => [...prev, { role: 'assistant', content: `已应用 ${pending.actions.length} 条变更。` }]);
      setPending(null);
      setError('');
    } catch (err) {
      setError(`应用失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return createPortal(
    <aside
      ref={panelRef}
      className={`project-ai${isOpen ? ' is-open' : ''}`}
      id="project-ai"
      aria-label="项目 AI"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose();
      }}
    >
      <header className="project-ai-head">
        <span>
          <IconSpark size={14} /> Project AI
        </span>
        <button onClick={onClose} aria-label="关闭 AI 面板">
          <IconClose />
        </button>
      </header>
      <div
        className="project-ai-body"
        ref={bodyRef}
        role="log"
        onScroll={({ currentTarget: body }) => {
          followLatest.current = body.scrollHeight - body.clientHeight - body.scrollTop < 32;
        }}
      >
        {!messages.length && (
          <p className="project-ai-hint">
            用一句话更新项目，例如「把开放图录的移动端适配标成完成，并记一条日志」。AI 只生成变更，确认后才会落盘。
          </p>
        )}
        {messages.map((message, index) => (
          <div key={index} ref={index === messages.length - 1 ? lastMessage : null} className={`ai-msg ${message.role}`}>
            {message.content}
          </div>
        ))}
        {busy && isOpen && <div className="ai-msg assistant ai-thinking">思考中…</div>}
        {pending && (
          <div className="ai-proposal">
            <p>待确认 <b>{String(pending.actions.length).padStart(2, '0')}</b></p>
            <ol>
              {pending.actions.map((action, index) => {
                const { target, detail } = describeChange(action, projects, milestones);
                return (
                  <li key={index}>
                    <strong className={action.type.endsWith('.delete') ? 'ai-destructive' : undefined}>
                      {ACTION_LABEL[action.type]}
                    </strong>
                    <span>{target}</span>
                    {detail && <p>{detail}</p>}
                  </li>
                );
              })}
            </ol>
            <div className="ai-proposal-actions">
              <button
                className="button button-secondary"
                onClick={() => {
                  followLatest.current = true;
                  restorePanelFocus();
                  setPending(null);
                  setError('');
                }}
              >
                取消
              </button>
              <button className="button button-primary" onClick={confirm}>
                确认应用
              </button>
            </div>
          </div>
        )}
        {error && <p className="ai-error" role="alert">{error}</p>}
      </div>
      <form className="project-ai-form" onSubmit={send}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="项目 AI 消息"
          placeholder={pending ? '请先确认或取消上方变更' : '描述项目进展或要改的内容…'}
          readOnly={busy || !!pending}
        />
        <button type="submit" disabled={busy || !!pending || !input.trim()}>
          发送
        </button>
      </form>
    </aside>,
    document.body
  );
}
