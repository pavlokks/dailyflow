import test from 'node:test';
import assert from 'node:assert/strict';
import { pickFallbackTask, sanitizeNextAction, sanitizeTasks } from '../services/aiService.js';

test('AI task decomposition preserves scheduling fields with validated values', () => {
  const [task] = sanitizeTasks([{
    title: 'Prepare materials',
    description: 'Collect notes',
    deadline: '2026-12-01',
    priority: 'high',
    estimatedDurationMinutes: 75,
    importance: 5,
    preferredTimeWindow: { startTime: '09:30', endTime: '11:00' },
  }], 'Prepare exam');

  assert.deepEqual(task, {
    title: 'Prepare materials',
    description: 'Collect notes',
    deadline: '2026-12-01',
    priority: 'high',
    estimatedDurationMinutes: 75,
    importance: 5,
    preferredTimeWindow: { startTime: '09:30', endTime: '11:00' },
  });
});

test('invalid or absent AI scheduling fields are replaced with safe editable defaults', () => {
  const [task] = sanitizeTasks([{
    title: 'Draft task',
    priority: 'urgent',
    estimatedDurationMinutes: -1,
    importance: 8,
    preferredTimeWindow: { startTime: '13:00', endTime: '10:00' },
  }], 'Plan');

  assert.equal(task.priority, 'medium');
  assert.equal(task.estimatedDurationMinutes, 30);
  assert.equal(task.importance, 3);
  assert.equal(task.preferredTimeWindow, null);
});

test('AI fallback recommendations rank importance and preferred time using shared scoring', () => {
  const tasks = [
    { _id: 'priority', title: 'High priority', priority: 'high', importance: 1, estimatedDurationMinutes: 40 },
    { _id: 'importance', title: 'Important now', priority: 'medium', importance: 5, estimatedDurationMinutes: 40, preferredTimeWindow: { startTime: '10:00', endTime: '11:00' } },
  ];
  assert.equal(pickFallbackTask(tasks, { currentTime: '2026-11-27T10:30:00.000Z', userTime: { timezone: 'UTC' } })._id, 'importance');
});

test('AI fallback recommendation follows the next unfinished saved schedule block', () => {
  const tasks = [
    { _id: 'high', title: 'Higher score', priority: 'high', importance: 5 },
    { _id: 'planned', title: 'Next in plan', priority: 'low', importance: 1 },
  ];
  const context = {
    schedule: { entries: [
      { taskId: 'completed', status: 'completed', plannedStart: '2026-11-27T09:00:00Z' },
      { taskId: 'planned', status: 'planned', plannedStart: '2026-11-27T10:00:00Z' },
      { taskId: 'high', status: 'planned', plannedStart: '2026-11-27T11:00:00Z' },
    ] },
  };
  assert.equal(pickFallbackTask(tasks, context)._id, 'planned');
});

test('next action rejects an AI-invented clock time and returns the schedule time in the profile timezone', () => {
  const context = {
    tasks: [{ _id: 'morning', title: 'Morning prep', priority: 'high' }],
    schedule: {
      timeZone: 'Europe/Kyiv',
      entries: [{
        taskId: 'morning', status: 'planned', plannedStart: '2026-11-28T07:00:00.000Z',
      }],
    },
  };
  const result = sanitizeNextAction({
    taskId: 'morning', title: 'Morning prep', action: 'Prepare the documents.',
    reason: 'Завтра о 07:00 у вас починається робота.', focusMinutes: 15,
  }, context);

  assert.equal(result.taskId, 'morning');
  assert.equal(result.scheduledFor.time, '09:00');
  assert.equal(result.scheduledFor.timeZone, 'Europe/Kyiv');
  assert.doesNotMatch(result.reason, /07:00/);
});

test('next action cannot recommend a task other than the next task in the saved schedule', () => {
  const context = {
    tasks: [
      { _id: 'first', title: 'First in plan', priority: 'low' },
      { _id: 'other', title: 'Other task', priority: 'high' },
    ],
    schedule: { timeZone: 'UTC', entries: [
      { taskId: 'first', status: 'planned', plannedStart: '2026-11-28T09:00:00.000Z' },
      { taskId: 'other', status: 'planned', plannedStart: '2026-11-28T10:00:00.000Z' },
    ] },
  };
  const result = sanitizeNextAction({
    taskId: 'other', title: 'Other task', action: 'Do other task.', reason: 'It has higher priority.',
  }, context);
  assert.equal(result.taskId, 'first');
});
