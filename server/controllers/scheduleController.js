import Event from '../models/Event.js';
import Task from '../models/Task.js';
import { buildSchedule, localDateTimeToInstant } from '../services/scheduling/scheduleEngine.js';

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
    const [tasks, allEvents] = await Promise.all([
      Task.find({ user: req.user._id, deletedAt: null, completed: false }).lean(),
      Event.find({ user: req.user._id, deletedAt: null }).sort({ date: 1 }).lean(),
    ]);
    const fixedEvents = allEvents.filter((event) => {
      const start = new Date(event.date).getTime();
      const duration = Number.isInteger(event.durationMinutes) && event.durationMinutes > 0 ? event.durationMinutes : 60;
      return start < dayEnd && start + duration * 60_000 > dayStart;
    });
    const schedule = buildSchedule({ tasks, fixedEvents: allEvents, now, date: selectedDate, ...availability });
    return res.json({ schedule, fixedEvents: fixedEvents.map((event) => ({
      _id: event._id,
      title: event.title,
      description: event.description,
      date: event.date,
      durationMinutes: Number.isInteger(event.durationMinutes) && event.durationMinutes > 0 ? event.durationMinutes : 60,
    })) });
  } catch (error) {
    return res.status(400).json({ message: error.message || 'Could not generate schedule.' });
  }
};
