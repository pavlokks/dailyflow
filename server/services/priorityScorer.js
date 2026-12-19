import {
  SCORE_WEIGHTS,
  TIME_CONTEXT_HORIZON_MINUTES,
  URGENCY_HORIZON_HOURS,
} from '../config/priorityScoring.js';

const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const priorityValues = { low: 0, medium: 0.5, high: 1 };
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

const asDate = (value, label) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${label} must be a valid date`);
  return date;
};

const getLocalMinutes = (date, timeZone) => {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
    }).formatToParts(date);
  } catch {
    throw new TypeError('timeZone must be a valid IANA timezone');
  }
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return Number(values.hour) * 60 + Number(values.minute);
};

const parseTime = (value, label) => {
  if (typeof value !== 'string' || !timePattern.test(value)) {
    throw new TypeError(`${label} must use HH:mm format`);
  }
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};

export const calculateUrgency = (task, now = new Date(), horizonHours = URGENCY_HORIZON_HOURS) => {
  if (task.deadline === undefined || task.deadline === null || task.deadline === '') return 0;
  if (!Number.isFinite(horizonHours) || horizonHours <= 0) throw new RangeError('horizonHours must be positive');
  const currentTime = asDate(now, 'now').getTime();
  const deadline = asDate(task.deadline, 'deadline').getTime();
  const durationMinutes = Number(task.estimatedDurationMinutes) || 0;
  const slack = deadline - currentTime - Math.max(0, durationMinutes) * 60_000;
  return clamp(1 - slack / (horizonHours * 3_600_000));
};

export const calculateTimeFactor = (task, now = new Date(), timeZone = 'UTC', contextHorizonMinutes = TIME_CONTEXT_HORIZON_MINUTES) => {
  const window = task.preferredTimeWindow;
  if (!window) return 0.5;
  if (!Number.isFinite(contextHorizonMinutes) || contextHorizonMinutes <= 0) {
    throw new RangeError('contextHorizonMinutes must be positive');
  }
  const start = parseTime(window.startTime, 'preferredTimeWindow.startTime');
  const end = parseTime(window.endTime, 'preferredTimeWindow.endTime');
  if (start >= end) throw new RangeError('preferredTimeWindow.startTime must be earlier than endTime');
  const currentMinutes = getLocalMinutes(asDate(now, 'now'), timeZone);
  const distance = currentMinutes < start
    ? start - currentMinutes
    : currentMinutes > end ? currentMinutes - end : 0;
  return clamp(1 - distance / contextHorizonMinutes);
};

export const calculateTaskScore = (task, {
  now = new Date(),
  timeZone = 'UTC',
  weights = SCORE_WEIGHTS,
  urgencyHorizonHours = URGENCY_HORIZON_HOURS,
  contextHorizonMinutes = TIME_CONTEXT_HORIZON_MINUTES,
} = {}) => {
  const weightTotal = weights.priority + weights.urgency + weights.importance + weights.time;
  if ([weights.priority, weights.urgency, weights.importance, weights.time].some((weight) => !Number.isFinite(weight) || weight < 0) || Math.abs(weightTotal - 1) > 1e-9) {
    throw new RangeError('Scoring weights must be non-negative and sum to 1');
  }

  const P_i = priorityValues[task.priority] ?? priorityValues.medium;
  const importance = Number(task.importance ?? 3);
  const I_i = clamp((importance - 1) / 4);
  const D_i = calculateUrgency(task, now, urgencyHorizonHours);
  const T_i = calculateTimeFactor(task, now, timeZone, contextHorizonMinutes);
  const R_i = clamp(weights.priority * P_i + weights.urgency * D_i + weights.importance * I_i + weights.time * T_i);
  return { P_i, D_i, I_i, T_i, R_i };
};
