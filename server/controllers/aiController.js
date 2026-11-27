import {
  generateAssistantReplyWithAI,
  generateDailySummaryWithAI,
  generateScheduleExplanationWithAI,
  generateNextActionWithAI,
  generateTasksWithAI,
} from '../services/aiService.js';
import Event from '../models/Event.js';
import Task from '../models/Task.js';
import Schedule from '../models/Schedule.js';
import { normalizeLegacyDateOnlyDeadline } from '../utils/zonedDateTime.js';

const fetchWeatherSnapshot = async (user) => {
  const city = user?.city?.trim();
  const apiKey = process.env.OPENWEATHER_API_KEY;

  if (!city) {
    return {
      city: '',
      available: false,
      reason: 'city_missing',
    };
  }

  if (!apiKey) {
    return {
      city,
      available: false,
      reason: 'api_key_missing',
    };
  }

  try {
    const params = new URLSearchParams({
      appid: apiKey,
      q: city,
      units: 'metric',
    });
    const response = await fetch(
      `https://api.openweathermap.org/data/2.5/weather?${params.toString()}`,
    );
    const weatherData = await response.json();

    if (!response.ok) {
      return {
        city,
        available: false,
        reason: weatherData.message || 'weather_request_failed',
      };
    }

    return {
      available: true,
      city,
      clouds: weatherData.clouds?.all ?? null,
      description: weatherData.weather?.[0]?.description ?? null,
      feelsLike: weatherData.main?.feels_like ?? null,
      humidity: weatherData.main?.humidity ?? null,
      pressure: weatherData.main?.pressure ?? null,
      temperature: weatherData.main?.temp ?? null,
      windSpeed: weatherData.wind?.speed ?? null,
    };
  } catch (error) {
    return {
      city,
      available: false,
      reason: error.message,
    };
  }
};

const getLocalDateKey = (date, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const formatLocalClock = (value, timeZone) => new Intl.DateTimeFormat('en-GB', {
  timeZone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}).format(new Date(value));

const loadUserAIContext = async (user) => {
  const userId = user._id;
  const timeZone = user.timezone || 'Europe/Kyiv';
  const now = new Date();
  const dateKey = getLocalDateKey(now, timeZone);
  const [tasks, events, savedSchedule] = await Promise.all([
    Task.find({
      user: userId,
      deletedAt: null,
    })
      .populate('project', 'name')
      .sort({ createdAt: -1 })
      .lean(),
    Event.find({
      user: userId,
      deletedAt: null,
    })
      .sort({ date: 1 })
      .lean(),
    Schedule.findOne({ user: userId, dateKey }).lean(),
  ]);

  return {
    currentTime: now.toISOString(),
    events,
    tasks: tasks.map((task) => task.deadline ? {
      ...task,
      deadline: normalizeLegacyDateOnlyDeadline(task.deadline, timeZone),
    } : task),
    schedule: savedSchedule ? {
      date: savedSchedule.dateKey,
      timeZone: savedSchedule.timeZone,
      entries: (savedSchedule.entries || []).map((entry) => ({
        taskId: String(entry.taskId || ''),
        title: entry.title,
        status: entry.status,
        plannedStart: entry.plannedStart,
        plannedEnd: entry.plannedEnd,
        actualStart: entry.actualStart,
        actualEnd: entry.actualEnd,
      })),
    } : null,
    user: {
      city: user.city || '',
      name: user.name || '',
      timezone: user.timezone || 'Europe/Kyiv',
      workingHours: user.workingHours || { startTime: '09:00', endTime: '18:00' },
      workingDays: user.workingDays || [1, 2, 3, 4, 5],
    },
    weather: await fetchWeatherSnapshot(user),
  };
};

const buildUserTimeContext = (body = {}, user = {}) => ({
  localTime: new Date().toISOString(),
  timezone: user.timezone || (typeof body.timezone === 'string' ? body.timezone : ''),
});

export const generateTasks = async (req, res) => {
  const { goal } = req.body;
  const userTime = buildUserTimeContext(req.body, req.user);

  if (!goal?.trim()) {
    console.warn('[AI] POST /api/ai/generate-tasks відмовлено: ціль пропущена');
    return res.status(400).json({
      message: 'Ціль необхідна',
    });
  }

  console.log('[AI] POST /api/ai/generate-tasks', {
    userId: req.user?._id?.toString(),
    goalLength: goal.trim().length,
  });

  const taskPlan = await generateTasksWithAI(goal, {
    userTime,
    availability: {
      timezone: req.user.timezone || 'Europe/Kyiv',
      workingHours: req.user.workingHours || { startTime: '09:00', endTime: '18:00' },
      workingDays: req.user.workingDays || [1, 2, 3, 4, 5],
    },
  });

  console.log('[AI] POST /api/ai/generate-tasks completed', {
    tasks: taskPlan.tasks.length,
  });

  return res.json(taskPlan);
};

export const generateDailySummary = async (req, res) => {
  const { weather: requestWeather = {} } = req.body;
  const userTime = buildUserTimeContext(req.body, req.user);
  const context = await loadUserAIContext(req.user);
  const { events, tasks } = context;
  const weather =
    requestWeather && Object.keys(requestWeather).length > 0 ? requestWeather : context.weather;

  console.log('[AI] POST /api/ai/daily-summary', {
    userId: req.user?._id?.toString(),
    tasks: tasks.length,
    events: events.length,
    hasWeather: Boolean(weather && Object.keys(weather).length > 0),
  });

  const summary = await generateDailySummaryWithAI({
    events,
    tasks,
    schedule: context.schedule,
    availability: context.user,
    userTime,
    weather,
  });

  console.log('[AI] POST /api/ai/daily-summary завершено');

  return res.json(summary);
};

// Explanations are generated only from a saved deterministic schedule. The AI
// endpoint cannot create, move, or reprioritize schedule entries.
export const explainSchedule = async (req, res) => {
  const { date } = req.body || {};
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ message: 'Date must use YYYY-MM-DD format.' });
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return res.status(400).json({ message: 'Date must be a valid calendar date.' });
  }

  const saved = await Schedule.findOne({ user: req.user._id, dateKey: date }).lean();
  if (!saved) return res.status(404).json({ message: 'Generate a schedule for this date first.' });
  const taskIds = (saved.entries || []).map((entry) => entry.taskId).filter(Boolean);
  const tasks = await Task.find({ user: req.user._id, _id: { $in: taskIds } })
    .select('title priority importance deadline estimatedDurationMinutes preferredTimeWindow')
    .lean();
  const taskById = new Map(tasks.map((task) => [String(task._id), {
    ...task,
    deadline: task.deadline ? normalizeLegacyDateOnlyDeadline(task.deadline, saved.timeZone || 'UTC') : task.deadline,
  }]));
  const timeZone = saved.timeZone || 'UTC';
  const now = new Date();
  const isOnScheduleDate = (value) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: saved.timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
    return `${parts.year}-${parts.month}-${parts.day}` === date;
  };
  const scheduled = [];
  const unscheduled = [];
  for (const entry of saved.entries || []) {
    const task = taskById.get(String(entry.taskId)) || {};
    const deadlineValue = entry.deadline || task.deadline || null;
    const deadline = deadlineValue ? normalizeLegacyDateOnlyDeadline(deadlineValue, saved.timeZone || 'UTC') : null;
    const item = {
      taskId: String(entry.taskId || ''),
      title: entry.title || task.title || 'Task',
      priority: task.priority || 'medium',
      importance: task.importance || 3,
      deadline,
      durationMinutes: entry.durationMinutes ?? task.estimatedDurationMinutes ?? null,
      preferredTimeWindow: task.preferredTimeWindow || null,
      rating: entry.rating ?? 0,
      scoreComponents: entry.scoreComponents || {},
    };
    if (entry.status === 'unscheduled') {
      unscheduled.push({ ...item, reason: entry.reason || 'insufficient_time' });
    } else if (['planned', 'in_progress', 'completed'].includes(entry.status) && entry.plannedStart && entry.plannedEnd) {
      const start = entry.actualStart || entry.plannedStart;
      const end = entry.actualEnd || entry.plannedEnd;
      scheduled.push({
        ...item,
        start,
        end,
        localStart: formatLocalClock(start, timeZone),
        localEnd: formatLocalClock(end, timeZone),
        status: entry.status,
      });
    }
  }
  scheduled.sort((first, second) => new Date(first.start) - new Date(second.start));
  const deadlineRisks = [
    ...scheduled.filter((item) => item.status !== 'completed' && item.deadline && new Date(item.end) > new Date(item.deadline))
      .map((item) => ({ taskId: item.taskId, title: item.title, kind: 'planned_after_deadline', deadline: item.deadline })),
    ...unscheduled.filter((item) => item.deadline && new Date(item.deadline) < now)
      .map((item) => ({ taskId: item.taskId, title: item.title, kind: 'already_overdue', deadline: item.deadline })),
    ...unscheduled.filter((item) => item.deadline && new Date(item.deadline) >= now && isOnScheduleDate(item.deadline))
      .map((item) => ({ taskId: item.taskId, title: item.title, kind: 'due_today_unscheduled', deadline: item.deadline })),
  ];
  const explanation = await generateScheduleExplanationWithAI({
    date, timeZone, scheduled, unscheduled, deadlineRisks,
    fixedEvents: (saved.fixedEvents || []).map((event) => ({ title: event.title, start: event.start, end: event.end })),
  });
  return res.json(explanation);
};

export const generateNextAction = async (req, res) => {
  const userTime = buildUserTimeContext(req.body, req.user);
  const context = await loadUserAIContext(req.user);
  const { events, tasks } = context;

  console.log('[AI] POST /api/ai/next-action', {
    userId: req.user?._id?.toString(),
    tasks: tasks.length,
    events: events.length,
  });

  const recommendation = await generateNextActionWithAI({
    events,
    tasks,
    schedule: context.schedule,
    availability: context.user,
    userTime,
    weather: context.weather,
    currentTime: context.currentTime,
  });

  console.log('[AI] POST /api/ai/next-action завершено');

  return res.json(recommendation);
};

export const runAssistantCommand = async (req, res) => {
  const { message } = req.body;
  const userTime = buildUserTimeContext(req.body, req.user);

  if (!message?.trim()) {
    return res.status(400).json({
      message: 'Запит до помічника необхідний',
    });
  }

  const context = await loadUserAIContext(req.user);

  console.log('[AI] POST /api/ai/command', {
    userId: req.user?._id?.toString(),
    messageLength: message.trim().length,
    tasks: context.tasks.length,
    events: context.events.length,
  });

  const reply = await generateAssistantReplyWithAI({
    context: {
      ...context,
      availability: context.user,
      userTime,
    },
    message: message.trim(),
  });

  return res.json(reply);
};
