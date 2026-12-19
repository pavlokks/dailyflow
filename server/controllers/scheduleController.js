import { localDateTimeToInstant } from '../services/scheduling/scheduleEngine.js';
import { generateUserSchedule, getUserSchedule, rescheduleUserDay } from '../services/scheduling/schedulePersistence.js';

const localDateKey = (date, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const nextDateKey = (date) => {
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
};

export const generateSchedule = async (req, res) => {
  try {
    const { date } = req.body || {};
    if (date !== undefined && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
      return res.status(400).json({ message: 'Date must use YYYY-MM-DD format.' });
    }

    const availability = {
      timeZone: req.user.timezone || 'Europe/Kyiv',
      workingDays: req.user.workingDays || [1, 2, 3, 4, 5],
      workingHours: req.user.workingHours || { startTime: '09:00', endTime: '18:00' },
    };
    const now = new Date();
    const selectedDate = date || localDateKey(now, availability.timeZone);
    const dayStart = localDateTimeToInstant(selectedDate, '00:00', availability.timeZone).getTime();
    const dayEnd = localDateTimeToInstant(nextDateKey(selectedDate), '00:00', availability.timeZone).getTime();
    const result = await generateUserSchedule(req.user, selectedDate, now);
    const fixedEvents = result.fixedEvents.filter((event) => {
      const start = new Date(event.date).getTime();
      return start < dayEnd && start + event.durationMinutes * 60_000 > dayStart;
    });
    return res.json({ ...result, fixedEvents });
  } catch (error) {
    return res.status(400).json({ message: error.message || 'Could not generate schedule.' });
  }
};

export const getSchedule = async (req, res) => {
  try {
    const result = await getUserSchedule(req.user, req.params.date);
    if (!result) return res.status(404).json({ message: 'No saved schedule for this date.' });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }
};

export const reschedule = async (req, res) => {
  try {
    const { date, trigger, taskId, actualStart, actualEnd } = req.body || {};
    if (date !== undefined && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))) return res.status(400).json({ message: 'Date must use YYYY-MM-DD format.' });
    const supportedTriggers = ['manual', 'task_started', 'task_finished_early', 'task_finished_late', 'task_completed'];
    if (trigger !== undefined && !supportedTriggers.includes(trigger)) return res.status(400).json({ message: 'Unsupported rescheduling trigger.' });
    for (const [label, value] of [['actualStart', actualStart], ['actualEnd', actualEnd]]) {
      if (value !== undefined && Number.isNaN(new Date(value).getTime())) return res.status(400).json({ message: `${label} must be a valid date.` });
    }
    if (actualStart && actualEnd && new Date(actualEnd) < new Date(actualStart)) return res.status(400).json({ message: 'actualEnd cannot be earlier than actualStart.' });
    const result = await rescheduleUserDay(req.user, { date, trigger, taskId, actualStart, actualEnd });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ message: error.message || 'Could not reschedule this day.' });
  }
};
