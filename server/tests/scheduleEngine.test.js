import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchedule, getFreeIntervals, localDateTimeToInstant } from '../services/scheduling/scheduleEngine.js';

const date = '2026-05-12';
const now = new Date('2026-05-12T08:00:00.000Z');
const hours = { startTime: '09:00', endTime: '18:00' };
const task = (id, estimatedDurationMinutes, fields = {}) => ({ _id: id, title: id, priority: 'medium', importance: 3, estimatedDurationMinutes, ...fields });
const eventAt = (hour, durationMinutes, id = String(hour)) => ({ _id: id, date: new Date(`${date}T${String(hour).padStart(2, '0')}:00:00.000Z`), durationMinutes });
const plan = (tasks, fixedEvents = [], options = {}) => buildSchedule({ tasks, fixedEvents, date, now, timeZone: 'UTC', workingDays: [1, 2, 3, 4, 5], workingHours: hours, ...options });

test('places a single task fully inside the workday', () => {
  const result = plan([task('one', 60)]);
  assert.equal(result.scheduled.length, 1);
  assert.equal(result.scheduled[0].start.toISOString(), `${date}T09:00:00.000Z`);
  assert.equal(result.scheduled[0].end - result.scheduled[0].start, 60 * 60_000);
});

test('places multiple tasks without overlap and preserves their full durations', () => {
  const result = plan([task('a', 90), task('b', 30), task('c', 60)]);
  assert.equal(result.scheduled.length, 3);
  for (let i = 1; i < result.scheduled.length; i += 1) assert.ok(result.scheduled[i - 1].end <= result.scheduled[i].start);
  assert.deepEqual(result.scheduled.map((entry) => entry.durationMinutes), [30, 60, 90]);
});

test('fixed event in the middle of the day splits free time and stays unchanged', () => {
  const fixed = eventAt(12, 60, 'fixed');
  const before = fixed.date.getTime();
  const result = plan([task('long', 240)], [fixed]);
  assert.equal(result.scheduled[0].start.toISOString(), `${date}T13:00:00.000Z`);
  assert.equal(fixed.date.getTime(), before);
});

test('overlapping fixed events are merged when free intervals are calculated', () => {
  const free = getFreeIntervals({
    date, now, timeZone: 'UTC', workingDays: [2], workingHours: hours,
    fixedEvents: [eventAt(11, 120, 'a'), eventAt(12, 120, 'b')],
  });
  assert.deepEqual(free.map(({ start, end }) => [start.toISOString(), end.toISOString()]), [
    [`${date}T09:00:00.000Z`, `${date}T11:00:00.000Z`],
    [`${date}T14:00:00.000Z`, `${date}T18:00:00.000Z`],
  ]);
});

test('respects differing task durations and returns full slot accounting', () => {
  const result = plan([task('small', 25), task('large', 110)]);
  assert.equal(result.scheduledMinutes, 135);
  assert.equal(result.availableMinutes, 540);
  assert.ok(result.scheduled.every((entry) => entry.end - entry.start === entry.durationMinutes * 60_000));
});

test('availableMinutes is the full-day capacity even when planning starts later that day', () => {
  const result = plan([task('afternoon', 60)], [], { now: new Date(`${date}T14:00:00.000Z`) });
  assert.equal(result.scheduled[0].start.toISOString(), `${date}T14:00:00.000Z`);
  assert.equal(result.scheduledMinutes, 60);
  assert.equal(result.availableMinutes, 540);
});

test('availableMinutes excludes fixed events but not preserved task blockers', () => {
  const fixed = eventAt(12, 60, 'fixed');
  const preservedTask = { date: new Date(`${date}T09:00:00.000Z`), durationMinutes: 120 };
  const result = plan([], [fixed, preservedTask], { capacityFixedEvents: [fixed] });
  assert.equal(result.availableMinutes, 480);
});

test('does not schedule a task past its deadline and reports deadline conflict', () => {
  const result = plan([task('due', 120, { deadline: `${date}T10:00:00.000Z` })]);
  assert.equal(result.scheduled.length, 0);
  assert.equal(result.unscheduled[0].reason, 'deadline_conflict');
  assert.equal(result.unscheduled[0].L_i, 1);
});

test('places a task inside its preferred time window when feasible', () => {
  const result = plan([task('preferred', 60, { preferredTimeWindow: { startTime: '14:00', endTime: '16:00' } })]);
  assert.equal(result.scheduled[0].start.toISOString(), `${date}T14:00:00.000Z`);
  assert.equal(result.scheduled[0].scoreComponents.T_i, 1);
});

test('returns insufficient_time and never truncates tasks when capacity is exceeded', () => {
  const result = plan([task('a', 300), task('b', 300)]);
  assert.equal(result.scheduled.length, 1);
  assert.equal(result.scheduled[0].durationMinutes, 300);
  assert.equal(result.unscheduled[0].reason, 'insufficient_time');
});

test('returns insufficient_time for a task longer than the whole available day', () => {
  const result = plan([task('too-long', 600)]);
  assert.equal(result.scheduled.length, 0);
  assert.equal(result.unscheduled[0].reason, 'insufficient_time');
});

test('uses configured work hours and reports outside-working-hours when day is over', () => {
  const result = plan([task('late', 30)], [], { workingHours: { startTime: '10:00', endTime: '12:00' }, now: new Date(`${date}T13:00:00.000Z`) });
  assert.equal(result.unscheduled[0].reason, 'outside_working_hours');
});

test('does not create work intervals on non-working days', () => {
  const result = plan([task('weekend', 30)], [], { date: '2026-05-16' });
  assert.equal(result.scheduled.length, 0);
  assert.equal(result.unscheduled[0].reason, 'outside_working_hours');
});

test('converts local work hours through timezone offsets and daylight-saving transitions', () => {
  const start = localDateTimeToInstant('2026-03-08', '00:00', 'America/New_York');
  const end = localDateTimeToInstant('2026-03-08', '04:00', 'America/New_York');
  assert.equal((end - start) / 3_600_000, 3);
  const result = buildSchedule({
    tasks: [task('dst', 60)], date: '2026-03-08', now: new Date('2026-03-07T12:00:00Z'),
    timeZone: 'America/New_York', workingDays: [7], workingHours: { startTime: '00:00', endTime: '04:00' },
  });
  assert.equal(result.availableMinutes, 180);
  assert.equal(result.scheduled[0].start.toISOString(), start.toISOString());
});

test('is deterministic and keeps all fixed-event/task intervals disjoint', () => {
  const events = [eventAt(11, 45, 'event-a'), eventAt(14, 30, 'event-b')];
  const tasks = [task('a', 60), task('b', 75), task('c', 90)];
  const first = plan(tasks, events);
  const second = plan(tasks, events);
  assert.deepEqual(first, second);
  for (const entry of first.scheduled) {
    for (const fixed of events) {
      const fixedEnd = fixed.date.getTime() + fixed.durationMinutes * 60_000;
      assert.ok(entry.end.getTime() <= fixed.date.getTime() || entry.start.getTime() >= fixedEnd);
    }
  }
  for (let i = 1; i < first.scheduled.length; i += 1) assert.ok(first.scheduled[i - 1].end <= first.scheduled[i].start);
});
