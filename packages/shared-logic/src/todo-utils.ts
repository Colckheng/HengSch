import type { Todo, RecurringTodo, CycleType } from '@hengsch/shared-types';
import { advanceRecurringRemind } from './reminder';

/** monthly +1 月：保留时刻，日期超目标月天数时收敛到月末（1/31 → 2/28） */
function addOneMonth(from: number): number {
  const d = new Date(from);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d.getTime();
}

function stepCycle(cycleType: CycleType, customCycleDays: number | undefined, from: number): number | undefined {
  switch (cycleType) {
    case 'daily':
      return from + 24 * 60 * 60 * 1000;
    case 'weekly':
      return from + 7 * 24 * 60 * 60 * 1000;
    case 'monthly':
      return addOneMonth(from);
    case 'custom':
      if (customCycleDays && customCycleDays > 0) return from + customCycleDays * 24 * 60 * 60 * 1000;
      return undefined;
    default:
      return undefined;
  }
}

/** 单步推进一个周期（不做「必须晚于 now」的收敛），供排程等需要逐轮展开的调用方使用 */
export function stepCycleDate(cycleType: CycleType, customCycleDays: number | undefined, from: number): number | undefined {
  return stepCycle(cycleType, customCycleDays, from);
}

/**
 * 计算循环任务的下次到期时间（保时刻推进）
 * @param anchor 上一轮 nextDueDate（保 HH:MM 不漂移）；缺省视为"当前时刻"
 * - anchor 尚未到期（提前完成后又取消完成）→ 维持本周期，不跳轮
 * - anchor 已过期 → 按周期逐轮推进到严格晚于 now 的最近一轮
 * - 步进上限 500 轮：耗尽后**返回最后一步**（可能是过去时刻），交由调用方/用户修正锚点；
 *   daily/weekly/custom 用绝对毫秒步进，跨 DST 本地 HH:MM 可能漂移 ±1h（monthly 走日历步进不受影响）
 */
export function calculateNextDueDate(
  cycleType: CycleType,
  customCycleDays?: number,
  anchor: number = Date.now(),
  now: number = Date.now()
): number | undefined {
  if (anchor > now) return anchor;
  let base = anchor;
  for (let i = 0; i < 500; i++) {
    const next = stepCycle(cycleType, customCycleDays, base);
    if (next === undefined) return undefined;
    if (next > now) return next;
    base = next;
  }
  return base;
}

/**
 * 推进循环待办到下一周期（完成即续期）：
 * 以已保存的 nextDueDate 为锚点保时刻推进，并重算该周期的提醒；
 * 未配置提醒的循环任务不生成新 remindAt。
 */
export function advanceRecurringTodo(todo: RecurringTodo, now: number = Date.now()): Todo {
  // 完成即进入下一周期：先跨过当前锚点一轮（提前完成也跳一轮，避免同一提醒立刻重弹），
  // 若下一轮已过期再继续收敛到严格晚于 now 的最近一轮。
  const anchor = todo.nextDueDate ?? now;
  const first = stepCycle(todo.cycleType, todo.customCycleDays, anchor);
  const nextDueDate = typeof first === 'number'
    ? calculateNextDueDate(todo.cycleType, todo.customCycleDays, first, now)
    : undefined;
  return {
    ...advanceRecurringRemind(todo, nextDueDate),
    status: 'pending',
    completedAt: undefined
  };
}

/**
 * 切换待办事项状态：
 * - 循环任务点“完成” → 直接推进到下一周期，保持 pending（完成即续期）
 * - 循环任务点“恢复” → 只恢复为 pending，不重复推进周期
 * - 一次性任务 → 在 pending / completed 之间切换
 */
export function toggleTodoStatus(todo: Todo, now: number = Date.now()): Todo {
  if (todo.type === 'recurring') {
    return todo.status === 'completed'
      ? { ...todo, status: 'pending', completedAt: undefined }
      : advanceRecurringTodo(todo as RecurringTodo, now);
  }
  const newStatus = todo.status === 'completed' ? 'pending' : 'completed';
  return { ...todo, status: newStatus, completedAt: newStatus === 'completed' ? now : undefined };
}

/**
 * 按状态排序待办事项：待办在前，已完成在后
 */
export function sortTodosByStatus(todos: Todo[]): Todo[] {
  return [
    ...todos.filter((todo) => todo.status === 'pending'),
    ...todos.filter((todo) => todo.status === 'completed')
  ];
}

/** 不可变前插；null 表示追加，失效 ID 或原位拖动不改变数组。 */
export function moveTodoBefore(todos: Todo[], draggedId: string, beforeId: string | null): Todo[] {
  const from = todos.findIndex(todo => todo.id === draggedId);
  const before = beforeId === null ? todos.length : todos.findIndex(todo => todo.id === beforeId);
  if (from === -1 || before === -1 || draggedId === beforeId) return todos;
  const to = before > from ? before - 1 : before;
  if (from === to) return todos;
  const next = [...todos];
  const [dragged] = next.splice(from, 1);
  next.splice(to, 0, dragged);
  return next;
}

/** 仅将有效、唯一的可见 ID 放回它们原来的槽位，始终使用当前 state 对象。 */
export function reorderTodosByIds(todos: Todo[], ids: string[]): Todo[] {
  const visible = new Map(todos.filter(todo => !todo.deleted).map(todo => [todo.id, todo]));
  const selected = new Set(ids.filter(id => visible.has(id)));
  const ordered = Array.from(selected, id => visible.get(id)!);
  let index = 0;
  const next = todos.map(todo =>
    !todo.deleted && selected.has(todo.id) ? ordered[index++] : todo
  );
  return next.every((todo, i) => todo === todos[i]) ? todos : next;
}

/**
 * 按分组筛选待办事项
 */
export function filterTodosByGroup(todos: Todo[], groupId?: string): Todo[] {
  if (!groupId) {
    return todos.filter((todo) => !todo.groupId || todo.groupId === 'default');
  }
  return todos.filter((todo) => todo.groupId === groupId);
}

/**
 * 生成新的待办事项ID
 */
export function generateTodoId(): string {
  return Date.now().toString();
}

/**
 * 生成新的分组ID
 */
export function generateGroupId(): string {
  return Date.now().toString();
}
