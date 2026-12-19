import { describe, expect, it } from 'vitest';
import type { Project, ProjectLog, ProjectMilestone } from '@hengsch/shared-types';
import {
  applyProjectActions,
  buildProjectSnapshot,
  clampProgress,
  deriveProgress,
  mergeProjectStates,
  parseProjectFile,
  refreshAutoProgress,
  visibleProjectPayload
} from './project';

const NOW = Date.parse('2026-12-04T12:00:00');
const DAY = 86_400_000;

const project = (over: Partial<Project> & { id: string }): Project => ({
  name: '项目',
  status: 'active',
  progress: 0,
  progressMode: 'auto',
  order: 0,
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  deviceId: 'dev-a',
  ...over
});

const milestone = (over: Partial<ProjectMilestone> & { id: string; projectId: string }): ProjectMilestone => ({
  title: '里程碑',
  status: 'todo',
  order: 0,
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  deviceId: 'dev-a',
  ...over
});

const log = (over: Partial<ProjectLog> & { id: string; projectId: string }): ProjectLog => ({
  at: NOW - DAY,
  text: '记录',
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  deviceId: 'dev-a',
  ...over
});

describe('项目进度推导', () => {
  it('clampProgress 归一到 0-100 整数', () => {
    expect(clampProgress(-5)).toBe(0);
    expect(clampProgress(101)).toBe(100);
    expect(clampProgress(33.6)).toBe(34);
    expect(clampProgress('x')).toBe(0);
  });

  it('doing 按半权重，skipped 不计入分母', () => {
    expect(deriveProgress([milestone({ id: 'm1', projectId: 'p1', status: 'done' })])).toBe(100);
    expect(
      deriveProgress([
        milestone({ id: 'm1', projectId: 'p1', status: 'done' }),
        milestone({ id: 'm2', projectId: 'p1', status: 'doing' })
      ])
    ).toBe(75);
    expect(
      deriveProgress([
        milestone({ id: 'm1', projectId: 'p1', status: 'done' }),
        milestone({ id: 'm2', projectId: 'p1', status: 'skipped' })
      ])
    ).toBe(100);
  });

  it('auto 项目回写推导值，manual 项目保持原值', () => {
    const auto = project({ id: 'p1', progressMode: 'auto', progress: 0 });
    const manual = project({ id: 'p2', progressMode: 'manual', progress: 42 });
    const out = refreshAutoProgress([auto, manual], [milestone({ id: 'm1', projectId: 'p1', status: 'done' })]);
    expect(out.find((p) => p.id === 'p1')!.progress).toBe(100);
    expect(out.find((p) => p.id === 'p2')!.progress).toBe(42);
  });
});

describe('mergeProjectStates', () => {
  it('两端各改一条里程碑都不丢', () => {
    const local = {
      projects: [project({ id: 'p1' })],
      milestones: [milestone({ id: 'm1', projectId: 'p1', title: '本地改', updatedAt: NOW })],
      logs: []
    };
    const remote = {
      projects: [project({ id: 'p1' })],
      milestones: [milestone({ id: 'm2', projectId: 'p1', title: '远端新增', updatedAt: NOW })],
      logs: []
    };
    const merged = mergeProjectStates(local, remote, NOW);
    expect(merged.milestones.map((m) => m.id).sort()).toEqual(['m1', 'm2']);
  });

  it('合并结果与输入顺序无关', () => {
    const a = {
      projects: [project({ id: 'p1', name: 'A', updatedAt: NOW })],
      milestones: [milestone({ id: 'm1', projectId: 'p1', updatedAt: NOW })],
      logs: [log({ id: 'l1', projectId: 'p1' })]
    };
    const b = {
      projects: [project({ id: 'p1', name: 'B', updatedAt: NOW - 1 })],
      milestones: [milestone({ id: 'm2', projectId: 'p1', updatedAt: NOW - 1 })],
      logs: [log({ id: 'l2', projectId: 'p1', at: NOW })]
    };
    expect(mergeProjectStates(a, b, NOW)).toEqual(mergeProjectStates(b, a, NOW));
  });

  it('孤儿里程碑/日志被丢弃', () => {
    const merged = mergeProjectStates(
      { projects: [project({ id: 'p1' })], milestones: [milestone({ id: 'm1', projectId: 'ghost' })], logs: [log({ id: 'l1', projectId: 'ghost' })] },
      {},
      NOW
    );
    expect(merged.milestones).toHaveLength(0);
    expect(merged.logs).toHaveLength(0);
  });

  it('过期墓碑被清除', () => {
    const merged = mergeProjectStates(
      {
        projects: [project({ id: 'p1', deleted: true, updatedAt: NOW - 31 * DAY })],
        milestones: [],
        logs: []
      },
      {},
      NOW
    );
    expect(merged.projects).toHaveLength(0);
  });
});

describe('parseProjectFile / visibleProjectPayload', () => {
  it('结构不符返回 null', () => {
    expect(parseProjectFile('{"version":2,"projects":[],"milestones":[],"logs":[]}')).toBeNull();
    expect(parseProjectFile('{"version":1,"projects":[]}')).toBeNull();
    expect(parseProjectFile('not-json')).toBeNull();
  });

  it('可见视图过滤墓碑与孤儿', () => {
    const visible = visibleProjectPayload({
      projects: [project({ id: 'p1' }), project({ id: 'p2', deleted: true })],
      milestones: [milestone({ id: 'm1', projectId: 'p1' }), milestone({ id: 'm2', projectId: 'p2' })],
      logs: []
    });
    expect(visible.projects.map((p) => p.id)).toEqual(['p1']);
    expect(visible.milestones.map((m) => m.id)).toEqual(['m1']);
  });
});

describe('applyProjectActions', () => {
  let seq = 0;
  const ctx = { now: NOW, deviceId: 'dev-ai', newId: () => `id-${++seq}` };
  const empty = { projects: [], milestones: [], logs: [] };

  it('创建项目后自动进度为 0', () => {
    const out = applyProjectActions(empty, [{ type: 'project.create', draft: { name: '新项目' } }], ctx);
    expect(out.projects).toHaveLength(1);
    expect(out.projects[0].progress).toBe(0);
    expect(out.projects[0].deviceId).toBe('dev-ai');
  });

  it('里程碑完成会推进 auto 进度', () => {
    const created = applyProjectActions(empty, [{ type: 'project.create', draft: { name: 'P' } }], ctx);
    const pid = created.projects[0].id;
    const added = applyProjectActions(
      created,
      [
        { type: 'milestone.add', projectId: pid, title: 'M1' },
        { type: 'milestone.add', projectId: pid, title: 'M2' }
      ],
      ctx
    );
    const done = applyProjectActions(
      added,
      [{ type: 'milestone.update', milestoneId: added.milestones[0].id, patch: { status: 'done' } }],
      ctx
    );
    expect(done.projects[0].progress).toBe(50);
  });

  it('progress.set 改为 manual 并留日志', () => {
    const created = applyProjectActions(empty, [{ type: 'project.create', draft: { name: 'P' } }], ctx);
    const pid = created.projects[0].id;
    const out = applyProjectActions(created, [{ type: 'progress.set', projectId: pid, progress: 30, note: '完成接口' }], ctx);
    expect(out.projects[0].progress).toBe(30);
    expect(out.projects[0].progressMode).toBe('manual');
    expect(out.logs[0].text).toBe('完成接口');
  });

  it('删除项目连带墓碑里程碑与日志', () => {
    const created = applyProjectActions(empty, [{ type: 'project.create', draft: { name: 'P' } }], ctx);
    const pid = created.projects[0].id;
    const added = applyProjectActions(
      created,
      [{ type: 'milestone.add', projectId: pid, title: 'M1' }, { type: 'log.add', projectId: pid, text: 'L1' }],
      ctx
    );
    const deleted = applyProjectActions(added, [{ type: 'project.delete', projectId: pid }], ctx);
    expect(deleted.projects[0].deleted).toBe(true);
    expect(deleted.milestones[0].deleted).toBe(true);
    expect(deleted.logs[0].deleted).toBe(true);
  });

  it('未知项目 / 空动作整批失败', () => {
    expect(() => applyProjectActions(empty, [], ctx)).toThrow();
    expect(() => applyProjectActions(empty, [{ type: 'progress.set', projectId: 'ghost', progress: 1 }], ctx)).toThrow();
  });
});

describe('buildProjectSnapshot', () => {
  it('限制项目数、里程碑与最近日志', () => {
    const snapshot = buildProjectSnapshot(
      {
        projects: [project({ id: 'p1' })],
        milestones: [milestone({ id: 'm1', projectId: 'p1' })],
        logs: [log({ id: 'l1', projectId: 'p1', at: NOW - 1 }), log({ id: 'l2', projectId: 'p1', at: NOW })]
      },
      10,
      1
    );
    expect(snapshot.projects[0].recentLogs).toHaveLength(1);
    expect(snapshot.projects[0].recentLogs[0].id).toBe('l2');
  });
});
