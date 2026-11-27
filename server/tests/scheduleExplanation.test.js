import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScheduleExplanationFallback, sanitizeScheduleExplanation } from '../services/aiService.js';

test('fallback explains scheduled order, unscheduled reasons, risks and first action without AI', () => {
  const explanation = buildScheduleExplanationFallback({
    date: '2026-11-27',
    scheduled: [
      { taskId: 'a', title: 'Urgent task', start: '2026-11-27T09:00:00Z', end: '2026-11-27T10:00:00Z', status: 'planned', priority: 'high', importance: 5, scoreComponents: { D_i: 0.8 } },
    ],
    unscheduled: [{ taskId: 'b', title: 'Later task', reason: 'insufficient_time' }],
    deadlineRisks: [{ taskId: 'b', title: 'Later task', kind: 'due_today_unscheduled' }],
  });

  assert.equal(explanation.source, 'fallback');
  assert.match(explanation.summary, /\p{Script=Cyrillic}/u);
  assert.match(explanation.summary, /1/);
  assert.match(explanation.taskExplanations[0].explanation, /Urgent task/);
  assert.match(explanation.unscheduledExplanations[0].explanation, /Later task/);
  assert.match(explanation.deadlineRisks[0].message, /Later task/);
  assert.match(explanation.recommendations[0].text, /Urgent task/);
  assert.match(explanation.recommendations[0].text, /\p{Script=Cyrillic}/u);
});

test('fallback explanation reports the preferred time window when it influenced the score', () => {
  const explanation = buildScheduleExplanationFallback({
    scheduled: [{
      taskId: 'windowed', title: 'Call client', start: '2026-11-27T10:00:00Z', end: '2026-11-27T10:30:00Z',
      status: 'planned', preferredTimeWindow: { startTime: '09:00', endTime: '11:00' },
      scoreComponents: { T_i: 0.9 },
    }],
  });
  assert.match(explanation.taskExplanations[0].explanation, /09:00–11:00/);
});

test('fallback handles an empty persisted schedule without throwing', () => {
  const explanation = buildScheduleExplanationFallback({ date: '2026-11-27' });
  assert.match(explanation.summary, /2026-11-27/);
  assert.equal(explanation.taskExplanations.length, 0);
  assert.equal(explanation.recommendations.length, 1);
});

test('AI explanation with invented clock times is replaced by time-safe fallback text', () => {
  const context = {
    date: '2026-11-28',
    timeZone: 'Europe/Kyiv',
    scheduled: [{
      taskId: 'task-1', title: 'Review documents', status: 'planned',
      start: '2026-11-28T07:00:00.000Z', end: '2026-11-28T08:00:00.000Z',
      localStart: '09:00', localEnd: '10:00', priority: 'high', importance: 4,
    }],
  };
  const result = sanitizeScheduleExplanation({
    summary: 'План охоплює період з 07:00 до 12:00.',
    taskExplanations: [{ taskId: 'task-1', explanation: 'Почніть о 07:00, це важлива задача.' }],
    recommendations: [{ taskId: 'task-1', text: 'Виконайте її о 07:00.' }],
  }, context);

  assert.equal(result.summary, buildScheduleExplanationFallback(context).summary);
  assert.doesNotMatch(result.summary, /\b07:00\b/);
  assert.doesNotMatch(result.taskExplanations[0].explanation, /\b07:00\b/);
  assert.doesNotMatch(result.recommendations[0].text, /\b07:00\b/);
});
