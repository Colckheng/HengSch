import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canPresent, markShown, sameQueue, type OpenReminder } from './reminder-queue';

const at = 1_700_000_000_000;

describe('reminder queue gate', () => {
  it('only presents while the session is running', () => {
    assert.equal(canPresent('running'), true);
    assert.equal(canPresent('locked'), false);
    assert.equal(canPresent('suspended'), false);
  });
});

describe('markShown', () => {
  it('stamps only the matching instance and keeps the first shown time', () => {
    const queue: OpenReminder[] = [
      { todoId: 'a', remindAt: at },
      { todoId: 'b', remindAt: at }
    ];
    const first = markShown(queue, 'a', at, 10);
    assert.deepEqual(first, [
      { todoId: 'a', remindAt: at, shownAt: 10 },
      { todoId: 'b', remindAt: at }
    ]);
    assert.deepEqual(markShown(first, 'a', at, 20), first);
  });

  it('does not stamp a rescheduled instance', () => {
    const queue: OpenReminder[] = [{ todoId: 'a', remindAt: at }];
    assert.deepEqual(markShown(queue, 'a', at + 1, 10), queue);
  });

  it('returns the same reference when nothing matches', () => {
    const queue: OpenReminder[] = [{ todoId: 'a', remindAt: at }];
    assert.equal(markShown(queue, 'missing', at, 10), queue);
  });
});

describe('sameQueue', () => {
  it('compares shownAt as part of the persisted queue', () => {
    assert.equal(sameQueue([{ todoId: 'a', remindAt: at }], [{ todoId: 'a', remindAt: at }]), true);
    assert.equal(sameQueue([{ todoId: 'a', remindAt: at }], [{ todoId: 'a', remindAt: at, shownAt: 1 }]), false);
  });
});
