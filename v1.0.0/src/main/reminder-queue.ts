/**
 * 纸片提醒队列的纯逻辑：锁屏门控 + 展示标记。
 * 这里不碰 Electron，便于 node:test 直接覆盖状态边界。
 */
export interface OpenReminder {
  todoId: string;
  remindAt: number;
  /** 纸片实际就绪（窗口可见并收到渲染队列）的时刻；未展示则不存在 */
  shownAt?: number;
}

export type SessionGate = 'running' | 'locked' | 'suspended';

/** 锁屏或休眠期间不展示新纸片；已经展示的保持原样 */
export function canPresent(gate: SessionGate): boolean {
  return gate === 'running';
}

/** 展示成功只在渲染层确认就绪后写入；重复确认不改变首次时间 */
export function markShown(queue: OpenReminder[], todoId: string, remindAt: number, now: number): OpenReminder[] {
  let changed = false;
  const next = queue.map((item) => {
    if (item.todoId !== todoId || item.remindAt !== remindAt || item.shownAt !== undefined) return item;
    changed = true;
    return { ...item, shownAt: now };
  });
  return changed ? next : queue;
}

export function sameQueue(a: OpenReminder[], b: OpenReminder[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
