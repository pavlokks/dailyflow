import { DEFAULT_SCHEDULING_SETTINGS } from '../../config/scheduling.js';
import { SCORE_WEIGHTS } from '../../config/priorityScoring.js';
import { calculateTaskScore, calculateTimeFactor } from '../priorityScorer.js';

const MINUTE_MS = 60_000;
const clockPattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

const assertTimeZone = (timeZone) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { throw new TypeError('timeZone must be a valid IANA timezone'); }
};

const parseDateKey = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError('date must use YYYY-MM-DD format');
  const [year, month, day] = value.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) throw new RangeError('date is not a calendar date');
  return { year, month, day };
};

const getLocalDateKey = (date, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const getZonedParts = (instant, timeZone) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).formatToParts(instant).map(({ type, value }) => [type, value]));

// Converts wall-clock time to an instant by resolving the IANA offset, including DST.
export const localDateTimeToInstant = (dateKey, time, timeZone) => {
  const { year, month, day } = parseDateKey(dateKey);
  if (typeof time !== 'string' || !clockPattern.test(time)) throw new TypeError('time must use HH:mm format');
  assertTimeZone(timeZone);
  const [hour, minute] = time.split(':').map(Number);
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = targetAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = getZonedParts(new Date(guess), timeZone);
    const representedAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
    const delta = targetAsUtc - representedAsUtc;
    if (delta === 0) return new Date(guess);
    guess += delta;
  }
  const finalParts = getZonedParts(new Date(guess), timeZone);
  if (Number(finalParts.year) !== year || Number(finalParts.month) !== month || Number(finalParts.day) !== day || Number(finalParts.hour) !== hour || Number(finalParts.minute) !== minute) {
    throw new RangeError(`Local time ${dateKey} ${time} does not exist in ${timeZone}`);
  }
  return new Date(guess);
};

const isoWeekday = (dateKey) => {
  const { year, month, day } = parseDateKey(dateKey);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
};

const mergeIntervals = (intervals) => {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const interval of sorted) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
};

export const getFreeIntervals = ({ date, now, timeZone, workingDays = [1, 2, 3, 4, 5], workingHours = { startTime: '09:00', endTime: '18:00' }, fixedEvents = [] }) => {
  parseDateKey(date);
  assertTimeZone(timeZone);
  if (!Array.isArray(workingDays) || workingDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) throw new TypeError('workingDays must contain ISO weekdays from 1 to 7');
  if (!workingHours || !clockPattern.test(workingHours.startTime || '') || !clockPattern.test(workingHours.endTime || '') || workingHours.startTime >= workingHours.endTime) throw new TypeError('workingHours must be a valid increasing HH:mm interval');
  if (!workingDays.includes(isoWeekday(date))) return [];

  let workStart = localDateTimeToInstant(date, workingHours.startTime, timeZone).getTime();
  const workEnd = localDateTimeToInstant(date, workingHours.endTime, timeZone).getTime();
  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(currentTime)) throw new TypeError('now must be a valid date');
  if (getLocalDateKey(new Date(currentTime), timeZone) === date) workStart = Math.max(workStart, currentTime);
  if (workStart >= workEnd) return [];

  const occupied = [];
  for (const event of fixedEvents) {
    if (event.deletedAt != null) continue;
    const start = new Date(event.date ?? event.start).getTime();
    const duration = Number(event.durationMinutes ?? 60);
    if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) continue;
    const end = start + duration * MINUTE_MS;
    const clippedStart = Math.max(start, workStart);
    const clippedEnd = Math.min(end, workEnd);
    if (clippedStart < clippedEnd) occupied.push({ start: clippedStart, end: clippedEnd });
  }

  const free = [];
  let cursor = workStart;
  for (const event of mergeIntervals(occupied)) {
    if (event.start > cursor) free.push({ start: new Date(cursor), end: new Date(event.start) });
    cursor = Math.max(cursor, event.end);
  }
  if (cursor < workEnd) free.push({ start: new Date(cursor), end: new Date(workEnd) });
  return free;
};

const preferredBounds = (window, date, timeZone) => {
  if (!window) return null;
  return {
    start: localDateTimeToInstant(date, window.startTime, timeZone).getTime(),
    end: localDateTimeToInstant(date, window.endTime, timeZone).getTime(),
  };
};

const findPlacement = (task, freeIntervals, date, timeZone, durationMs, deadline, currentScore, settings) => {
  const bounds = preferredBounds(task.preferredTimeWindow, date, timeZone);
  const candidates = [];
  for (const interval of freeIntervals) {
    const starts = new Set([interval.start.getTime()]);
    if (bounds) {
      const preferredStart = Math.max(interval.start.getTime(), bounds.start);
      if (preferredStart < bounds.end) starts.add(preferredStart);
    }
    for (const start of starts) {
      const end = start + durationMs;
      if (end > interval.end.getTime() || (deadline && end > deadline)) continue;
      const timeFactor = calculateTimeFactor(task, new Date(start), timeZone, settings.timeContextHorizonMinutes);
      const score = currentScore.R_i - SCORE_WEIGHTS.time * currentScore.T_i + SCORE_WEIGHTS.time * timeFactor;
      candidates.push({ start, end, score, timeFactor });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  return candidates[0] ?? null;
};

const taskId = (task) => String(task._id ?? task.id ?? task.title);

export const buildSchedule = ({
  tasks = [], fixedEvents = [], now = new Date(), date, timeZone = 'UTC',
  workingDays = [1, 2, 3, 4, 5], workingHours = { startTime: '09:00', endTime: '18:00' },
  settings = {},
} = {}) => {
  const currentTime = new Date(now);
  if (!Number.isFinite(currentTime.getTime())) throw new TypeError('now must be a valid date');
  assertTimeZone(timeZone);
  const selectedDate = date ?? getLocalDateKey(currentTime, timeZone);
  parseDateKey(selectedDate);
  const options = { ...DEFAULT_SCHEDULING_SETTINGS, ...settings };
  if (!Number.isFinite(options.lambda) || options.lambda < 0 || !Number.isFinite(options.deadlinePenaltyHorizonHours) || options.deadlinePenaltyHorizonHours <= 0) throw new RangeError('Invalid scheduling settings');

  let freeIntervals = getFreeIntervals({ date: selectedDate, now: currentTime, timeZone, workingDays, workingHours, fixedEvents });
  const planningDayEnd = localDateTimeToInstant(selectedDate, workingHours.endTime, timeZone).getTime();
  const eligibleTasks = tasks.filter((task) => !task.completed && task.deletedAt == null);
  const ranked = eligibleTasks.map((task) => {
    const score = calculateTaskScore(task, { now: currentTime, timeZone, urgencyHorizonHours: options.urgencyHorizonHours, contextHorizonMinutes: options.timeContextHorizonMinutes });
    const durationMinutes = Number(task.estimatedDurationMinutes);
    return { task, score, durationMinutes, deadline: task.deadline == null ? null : new Date(task.deadline).getTime() };
  }).sort((a, b) => {
    const densityA = a.durationMinutes > 0 ? a.score.R_i / a.durationMinutes : -Infinity;
    const densityB = b.durationMinutes > 0 ? b.score.R_i / b.durationMinutes : -Infinity;
    return densityB - densityA || (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || taskId(a.task).localeCompare(taskId(b.task));
  });

  const scheduled = [];
  const unscheduled = [];
  for (const item of ranked) {
    const { task, score, durationMinutes, deadline } = item;
    let reason;
    if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) reason = 'insufficient_time';
    else if (deadline !== null && deadline <= currentTime.getTime()) reason = 'deadline_conflict';
    else {
      const placement = findPlacement(task, freeIntervals, selectedDate, timeZone, durationMinutes * MINUTE_MS, deadline, score, options);
      if (!placement) {
        const hasWorktime = freeIntervals.length > 0;
        const canFitWithoutDeadline = freeIntervals.some((slot) => slot.end - slot.start >= durationMinutes * MINUTE_MS);
        if (deadline !== null && hasWorktime && canFitWithoutDeadline) reason = 'deadline_conflict';
        else if (!hasWorktime) reason = 'outside_working_hours';
        else if (task.preferredTimeWindow) reason = 'preferred_window_conflict';
        else reason = 'insufficient_time';
      } else {
        const start = new Date(placement.start);
        const end = new Date(placement.end);
        const lateHours = deadline === null ? 0 : Math.max(0, placement.end - deadline) / 3_600_000;
        const L_i = clamp(lateHours / options.deadlinePenaltyHorizonHours);
        const utility = clamp(placement.score - options.lambda * L_i);
        scheduled.push({ taskId: taskId(task), title: task.title, start, end, durationMinutes, deadline: task.deadline ?? null, rating: placement.score, scoreComponents: { ...score, T_i: placement.timeFactor, R_i: placement.score }, L_i, utility });
        const startMs = placement.start;
        const endMs = placement.end;
        freeIntervals = freeIntervals.flatMap((slot) => {
          const slotStart = slot.start.getTime();
          const slotEnd = slot.end.getTime();
          if (endMs <= slotStart || startMs >= slotEnd) return [slot];
          const split = [];
          if (slotStart < startMs) split.push({ start: slot.start, end: new Date(startMs) });
          if (endMs < slotEnd) split.push({ start: new Date(endMs), end: slot.end });
          return split;
        });
      }
    }
    if (reason) {
      const missedDeadline = deadline !== null && deadline <= planningDayEnd;
      const L_i = missedDeadline ? 1 : 0;
      unscheduled.push({ taskId: taskId(task), title: task.title, reason, rating: score.R_i, L_i });
    }
  }

  scheduled.sort((a, b) => a.start - b.start || a.taskId.localeCompare(b.taskId));
  return {
    date: selectedDate,
    timeZone,
    scheduled,
    unscheduled,
    freeIntervals,
    objectiveValue: scheduled.reduce((sum, entry) => sum + entry.rating, 0) - options.lambda * unscheduled.reduce((sum, entry) => sum + entry.L_i, 0),
    availableMinutes: getFreeIntervals({ date: selectedDate, now: currentTime, timeZone, workingDays, workingHours, fixedEvents }).reduce((sum, slot) => sum + (slot.end - slot.start) / MINUTE_MS, 0),
    scheduledMinutes: scheduled.reduce((sum, entry) => sum + entry.durationMinutes, 0),
  };
};
