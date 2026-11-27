import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTaskScore, calculateTimeFactor, calculateUrgency } from '../services/priorityScorer.js';

const now = new Date('2026-05-12T10:00:00.000Z');
const baseTask = { priority: 'medium', importance: 3 };

test('scores an ordinary task using normalized components', () => {
  assert.deepEqual(calculateTaskScore(baseTask, { now }), {
    P_i: 0.5, D_i: 0, I_i: 0.5, T_i: 0.5, R_i: 0.325,
  });
});

test('high priority increases the priority component and total score', () => {
  const ordinary = calculateTaskScore(baseTask, { now });
  const high = calculateTaskScore({ ...baseTask, priority: 'high' }, { now });
  assert.equal(high.P_i, 1);
  assert.ok(high.R_i > ordinary.R_i);
});

test('high importance maps to one and increases the total score', () => {
  const ordinary = calculateTaskScore(baseTask, { now });
  const important = calculateTaskScore({ ...baseTask, importance: 5 }, { now });
  assert.equal(important.I_i, 1);
  assert.ok(important.R_i > ordinary.R_i);
});

test('urgency rises as a deadline approaches, accounting for estimated duration', () => {
  const task = { ...baseTask, estimatedDurationMinutes: 60, deadline: '2026-05-12T12:00:00.000Z' };
  assert.equal(calculateUrgency(task, now), 1 - 60 / (72 * 60));
  assert.ok(calculateUrgency(task, now) > calculateUrgency(task, new Date('2026-05-11T10:00:00.000Z')));
});

test('overdue tasks receive maximum urgency', () => {
  assert.equal(calculateUrgency({ deadline: '2026-05-12T09:59:00.000Z' }, now), 1);
  assert.equal(calculateTaskScore({ ...baseTask, deadline: '2026-05-12T09:59:00.000Z' }, { now }).D_i, 1);
});

test('tasks without deadlines have zero urgency', () => {
  assert.equal(calculateUrgency(baseTask, now), 0);
  assert.equal(calculateTaskScore(baseTask, { now }).D_i, 0);
});

test('preferred time window rewards current-time match and gives a bounded proximity score', () => {
  const task = { preferredTimeWindow: { startTime: '09:00', endTime: '12:00' } };
  assert.equal(calculateTimeFactor(task, now, 'UTC'), 1);
  assert.equal(calculateTimeFactor(task, new Date('2026-05-12T13:00:00.000Z'), 'UTC'), 5 / 6);
  assert.equal(calculateTaskScore({ ...baseTask, ...task }, { now, timeZone: 'UTC' }).T_i, 1);
});

test('missing preferred time window uses a neutral time factor', () => {
  assert.equal(calculateTimeFactor({}, now), 0.5);
  assert.equal(calculateTaskScore(baseTask, { now }).T_i, 0.5);
});

test('identical tasks and context produce identical scores', () => {
  const first = calculateTaskScore({ ...baseTask, deadline: '2026-05-13T10:00:00.000Z' }, { now });
  const second = calculateTaskScore({ ...baseTask, deadline: '2026-05-13T10:00:00.000Z' }, { now });
  assert.deepEqual(first, second);
});

test('every component and total score remain in [0, 1]', () => {
  const result = calculateTaskScore({
    priority: 'high', importance: 5, estimatedDurationMinutes: 300,
    deadline: '2026-05-11T10:00:00.000Z',
    preferredTimeWindow: { startTime: '09:00', endTime: '11:00' },
  }, { now, timeZone: 'UTC' });
  for (const value of Object.values(result)) assert.ok(value >= 0 && value <= 1);
});

test('invalid time windows, dates, and scoring weights fail explicitly', () => {
  assert.throws(() => calculateTaskScore({ preferredTimeWindow: { startTime: '14:00', endTime: '10:00' } }, { now }), /earlier/);
  assert.throws(() => calculateTaskScore({ preferredTimeWindow: { startTime: '9am', endTime: '10:00' } }, { now }), /HH:mm/);
  assert.throws(() => calculateTaskScore({ deadline: 'invalid' }, { now }), /valid date/);
  assert.throws(() => calculateTaskScore(baseTask, { now, weights: { priority: 1, urgency: 1, importance: 1, time: 1 } }), /sum to 1/);
});
