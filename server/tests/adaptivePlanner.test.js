import test from 'node:test';
import assert from 'node:assert/strict';
import { getChangedEventIntervals, selectAffectedTaskIds } from '../services/scheduling/adaptivePlanner.js';
import { buildSchedule } from '../services/scheduling/scheduleEngine.js';

const at = (hour, minute = 0) => new Date(`2026-05-12T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`);
const planned = (taskId, start, end) => ({ taskId, status: 'planned', plannedStart: at(start), plannedEnd: at(end) });
const currentTasks = (ids) => ids.map((_id) => ({ _id, title: _id, estimatedDurationMinutes: 60, priority: 'medium', importance: 3 }));

test('early completion moves only remaining future tasks so the released time can be reused', () => {
  const entries = [{ taskId: 'done', status: 'completed', plannedStart: at(9), plannedEnd: at(10) }, planned('next', 11, 12), planned('later', 13, 14)];
  assert.deepEqual([...selectAffectedTaskIds({ entries, tasks: currentTasks(['done', 'next', 'later']), trigger: 'task_finished_early', completedTaskId: 'done', actualEnd: at(9, 30), now: at(9, 30) })].sort(), ['later', 'next']);
  const replanned = buildSchedule({
    tasks: [{ _id: 'next', title: 'Next', estimatedDurationMinutes: 60, priority: 'medium', importance: 3 }],
    fixedEvents: [{ date: at(9), durationMinutes: 30 }], date: '2026-05-12', now: at(9, 30),
    timeZone: 'UTC', workingDays: [2], workingHours: { startTime: '09:00', endTime: '12:00' },
  });
  assert.equal(replanned.scheduled[0].start.toISOString(), at(9, 30).toISOString());
});

test('late completion marks tasks whose current blocks are reached by the overrun as affected', () => {
  const entries = [planned('running', 9, 10), planned('conflict', 10, 11), planned('later', 12, 13)];
  assert.deepEqual([...selectAffectedTaskIds({ entries, tasks: currentTasks(['running', 'conflict', 'later']), trigger: 'task_finished_late', completedTaskId: 'running', actualEnd: at(10, 30), now: at(10, 30) })], ['conflict']);
});

test('a new fixed event affects only planned tasks whose blocks intersect it', () => {
  const entries = [planned('hit', 10, 11), planned('safe', 12, 13)];
  const changed = getChangedEventIntervals([], [{ eventId: 'new-event', start: at(10, 15), end: at(11, 15) }]);
  assert.deepEqual([...selectAffectedTaskIds({ entries, tasks: currentTasks(['hit', 'safe']), now: at(9), changedEventIntervals: changed })], ['hit']);
});

test('a deleted event releases its old interval and marks only overlapping task blocks affected', () => {
  const entries = [planned('released', 10, 11), planned('safe', 12, 13)];
  const changed = getChangedEventIntervals([{ eventId: 'old', start: at(10), end: at(11) }], []);
  assert.deepEqual([...selectAffectedTaskIds({ entries, tasks: currentTasks(['released', 'safe']), now: at(9), changedEventIntervals: changed })], ['released']);
});

test('newly created tasks are included without moving existing unaffected entries', () => {
  const entries = [planned('existing', 11, 12)];
  assert.deepEqual([...selectAffectedTaskIds({ entries, tasks: currentTasks(['existing', 'new']), now: at(9) })], ['new']);
});

test('a conflict after replanning is resolved without overlapping the fixed event', () => {
  const result = buildSchedule({
    tasks: [{ _id: 'move', title: 'Move me', estimatedDurationMinutes: 60, priority: 'high', importance: 4 }],
    fixedEvents: [{ _id: 'fixed', title: 'Fixed', date: at(10), durationMinutes: 60 }],
    date: '2026-05-12', now: at(9), timeZone: 'UTC', workingDays: [2], workingHours: { startTime: '09:00', endTime: '13:00' },
  });
  const item = result.scheduled[0];
  assert.ok(item.start >= at(11) || item.end <= at(10));
  assert.equal(item.durationMinutes, 60);
});

test('tasks that can no longer meet a deadline remain unscheduled after replanning', () => {
  const result = buildSchedule({
    tasks: [{ _id: 'due', title: 'Due soon', estimatedDurationMinutes: 90, priority: 'high', importance: 5, deadline: at(10, 15) }],
    fixedEvents: [{ _id: 'blocker', date: at(9), durationMinutes: 90 }],
    date: '2026-05-12', now: at(9), timeZone: 'UTC', workingDays: [2], workingHours: { startTime: '09:00', endTime: '13:00' },
  });
  assert.equal(result.scheduled.length, 0);
  assert.equal(result.unscheduled[0].reason, 'deadline_conflict');
});
