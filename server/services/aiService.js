import { GoogleGenAI } from '@google/genai';
import { calculateTaskScore } from './priorityScorer.js';

const allowedPriorities = ['low', 'medium', 'high'];

const logAI = (message, details = {}) => {
  const timestamp = new Date().toISOString();
  console.log(`[AI][${timestamp}] ${message}`, details);
};

const warnAI = (message, details = {}) => {
  const timestamp = new Date().toISOString();
  console.warn(`[AI][${timestamp}] ${message}`, details);
};

const getGeminiClient = () => {
  if (!process.env.GEMINI_API_KEY) {
    return null;
  }

  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
  });
};

const getModel = () => process.env.GEMINI_MODEL;

const normalizeGoal = (goal) => goal.trim().replace(/\s+/g, ' ');

const formatUserLocalTime = ({ localTime, timezone } = {}) => {
  if (!localTime) return '';

  const parsedDate = new Date(localTime);
  if (Number.isNaN(parsedDate.getTime())) return localTime;

  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        day: '2-digit',
        hour: '2-digit',
        hour12: false,
        minute: '2-digit',
        month: '2-digit',
        timeZone: timezone || 'UTC',
        year: 'numeric',
      })
        .formatToParts(parsedDate)
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, part.value]),
    );

    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  } catch {
    try {
      return new Intl.DateTimeFormat('uk-UA', {
      day: '2-digit',
      hour: '2-digit',
      hour12: false,
      minute: '2-digit',
      month: '2-digit',
      timeZone: timezone || 'UTC',
      year: 'numeric',
      })
        .format(parsedDate)
        .replace(',', '');
    } catch {
      return localTime;
    }
  }
};

const buildTimeInstruction = (userTime = {}) => {
  const timezone = userTime.timezone || 'невідомий';
  const localTime = formatUserLocalTime(userTime) || userTime.localTime || 'невідомий';

  return `Поточний локальний час користувача: ${localTime}
Часовий пояс: ${timezone}
Gemini не повинен самостійно вгадувати поточний час. Усі AI-поради, підсумки та відповіді, пов'язані з датою або часом, мають використовувати цей локальний час користувача.`;
};

const buildFallbackProjectName = (goal) => {
  const normalizedGoal = normalizeGoal(goal);
  const shortGoal =
    normalizedGoal.length > 48 ? `${normalizedGoal.slice(0, 45).trim()}...` : normalizedGoal;

  return shortGoal || 'Новий проєкт';
};

const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const stripCodeFence = (text = '') => {
  return text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
};

const getResponseText = (response) => {
  if (typeof response?.text === 'string') {
    return response.text;
  }

  if (typeof response?.text === 'function') {
    return response.text();
  }

  return '';
};

const generateJson = async ({ operation, prompt }) => {
  const client = getGeminiClient();
  const model = getModel();

  if (!client) {
    warnAI(`${operation}: GEMINI_API_KEY is missing, using local fallback`, {
      model,
    });
    return null;
  }

  const startedAt = Date.now();
  logAI(`${operation}: sending request to Gemini`, {
    model,
    promptLength: prompt.length,
  });

  const response = await client.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
    },
  });

  const text = stripCodeFence(getResponseText(response));

  logAI(`${operation}: Gemini response received`, {
    durationMs: Date.now() - startedAt,
    responseLength: text.length,
  });

  return text;
};

const fallbackTasks = (goal) => {
  const normalizedGoal = normalizeGoal(goal);

  return [
    {
      title: `Проаналізувати ціль: ${normalizedGoal}`,
      description: 'Визначити бажаний результат, дедлайн і потрібні матеріали.',
      estimatedDurationMinutes: 30,
      importance: 4,
      priority: 'high',
      preferredTimeWindow: null,
    },
    {
      title: `Скласти короткий план: ${normalizedGoal}`,
      description: 'Розбити ціль на кілька зрозумілих кроків.',
      estimatedDurationMinutes: 30,
      importance: 4,
      priority: 'high',
      preferredTimeWindow: null,
    },
    {
      title: `Зробити перший крок: ${normalizedGoal}`,
      description: 'Почати з найменшої практичної дії.',
      estimatedDurationMinutes: 45,
      importance: 3,
      priority: 'medium',
      preferredTimeWindow: null,
    },
    {
      title: `Перевірити прогрес: ${normalizedGoal}`,
      description: 'Оцінити результат і скоригувати наступні дії.',
      estimatedDurationMinutes: 20,
      importance: 2,
      priority: 'medium',
      preferredTimeWindow: null,
    },
  ];
};

const fallbackTaskPlan = (goal) => ({
  projectName: buildFallbackProjectName(goal),
  tasks: fallbackTasks(goal),
});

const validPreferredTimeWindow = (window) => {
  if (!window || typeof window !== 'object') return null;
  const validTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!validTime(window.startTime) || !validTime(window.endTime) || window.startTime >= window.endTime) return null;
  return { startTime: window.startTime, endTime: window.endTime };
};

export const sanitizeTasks = (tasks, goal) => {
  if (!Array.isArray(tasks)) {
    return fallbackTasks(goal);
  }

  const sanitizedTasks = tasks
    .filter((task) => task?.title)
    .slice(0, 8)
    .map((task, index) => ({
      title: String(task.title).trim(),
      description: String(task.description || '').trim(),
      deadline: task.deadline || null,
      priority: allowedPriorities.includes(task.priority) ? task.priority : 'medium',
      estimatedDurationMinutes: Number.isInteger(Number(task.estimatedDurationMinutes)) && Number(task.estimatedDurationMinutes) > 0 && Number(task.estimatedDurationMinutes) <= 1440
        ? Number(task.estimatedDurationMinutes)
        : fallbackTasks(goal)[index % 4].estimatedDurationMinutes,
      importance: Number.isInteger(Number(task.importance)) && Number(task.importance) >= 1 && Number(task.importance) <= 5
        ? Number(task.importance)
        : 3,
      preferredTimeWindow: validPreferredTimeWindow(task.preferredTimeWindow),
    }));

  return sanitizedTasks.length > 0 ? sanitizedTasks : fallbackTasks(goal);
};

const sanitizeTaskPlan = (taskPlan, goal) => {
  if (Array.isArray(taskPlan)) {
    return {
      projectName: buildFallbackProjectName(goal),
      tasks: sanitizeTasks(taskPlan, goal),
    };
  }

  return {
    projectName: String(taskPlan?.projectName || buildFallbackProjectName(goal)).trim(),
    tasks: sanitizeTasks(taskPlan?.tasks, goal),
  };
};

export const generateTasksWithAI = async (goal, { userTime, availability } = {}) => {
  const operation = 'generate-tasks';

  try {
    const prompt = `Ти допомагаєш користувачу DailyFlow розбити ціль на задачі.
${buildTimeInstruction(userTime)}
Налаштування доступності користувача (не створюй календарні слоти й не вигадуй конкретний бажаний час): ${JSON.stringify(availability || {})}

Згенеруй коротку нормальну назву проєкту і 4-6 практичних задач для цілі: "${normalizeGoal(goal)}".
Поверни тільки JSON-об'єкт без markdown:
{
  "projectName": "коротка назва проєкту українською",
  "tasks": [
    {
      "title": "коротка назва задачі українською",
      "description": "короткий опис українською",
      "deadline": "YYYY-MM-DD або null",
      "priority": "low | medium | high",
      "estimatedDurationMinutes": "ціла приблизна оцінка у хвилинах від 1 до 1440",
      "importance": "ціле число від 1 до 5",
      "preferredTimeWindow": { "startTime": "HH:mm", "endTime": "HH:mm" } або null
    }
  ]
}

Оцінюй тривалість приблизно й реалістично — користувач зможе її змінити. Не вигадуй бажаний інтервал: повертай null, якщо користувач не назвав конкретний час. Визначай важливість відносно цілі; не підміняй нею пріоритет.`;

    const text = await generateJson({ operation, prompt });

    if (!text) {
      logAI(`${operation}: local fallback returned`, {
        reason: 'missing_api_key',
        tasks: 4,
      });
      return fallbackTaskPlan(goal);
    }

    const parsedTasks = parseJson(text);

    if (!parsedTasks) {
      warnAI(`${operation}: invalid JSON from Gemini, using local fallback`, {
        preview: text.slice(0, 160),
      });
      return fallbackTaskPlan(goal);
    }

    const taskPlan = sanitizeTaskPlan(parsedTasks, goal);
    logAI(`${operation}: tasks ready`, {
      tasks: taskPlan.tasks.length,
      source: 'gemini',
    });

    return taskPlan;
  } catch (error) {
    warnAI(`${operation}: Gemini request failed, using local fallback`, {
      error: error.message,
    });
    return fallbackTaskPlan(goal);
  }
};

const fallbackDailySummary = ({ events = [], tasks = [], weather = {}, schedule = null }) => {
  const temperature =
    weather?.temperature !== undefined
      ? `${Math.round(weather.temperature) > 0 ? '+' : ''}${Math.round(weather.temperature)}°C`
      : 'без даних про погоду';
  const openTasks = tasks.filter((task) => !task.completed);
  const highPriorityTasks = openTasks.filter((task) => task.priority === 'high').length;
  const totalEstimatedMinutes = openTasks.reduce((total, task) => total + (Number(task.estimatedDurationMinutes) || 0), 0);
  const highImportanceTasks = openTasks.filter((task) => Number(task.importance ?? 3) >= 4).length;
  const remainingScheduledTasks = (schedule?.entries || []).filter((entry) => ['planned', 'in_progress'].includes(entry.status));

  return {
    summary: `Сьогодні у вас ${openTasks.length} відкритих задач, ${events.length} події${totalEstimatedMinutes ? ` та близько ${totalEstimatedMinutes} хв оцінених робіт` : ''}${schedule ? `; у плані ${remainingScheduledTasks.length} невиконаних блоків` : ''}; погода ${temperature}.`,
    advice:
      remainingScheduledTasks.length > 0
        ? 'Дотримуйтеся найближчого невиконаного блоку з розкладу; під час вибору враховуйте його тривалість і важливість.'
        : highPriorityTasks > 0
        ? `Спочатку перегляньте задачі з високим пріоритетом${highImportanceTasks ? `; ще ${highImportanceTasks} задач мають високу важливість` : ''}. Врахуйте оцінений час і бажаний інтервал.`
        : 'Оберіть одну відкриту задачу і почніть з неї.',
  };
};

const sanitizeSummary = (summary, context) => {
  if (!summary?.summary || !summary?.advice) {
    return fallbackDailySummary(context);
  }

  return {
    summary: String(summary.summary).trim(),
    advice: String(summary.advice).trim(),
  };
};

export const pickFallbackTask = (tasks = [], context = {}) => {
  const openTasks = tasks.filter((task) => !task.completed);

  if (openTasks.length === 0) {
    return null;
  }

  const scheduledEntries = (context.schedule?.entries || [])
    .filter((entry) => ['planned', 'in_progress'].includes(entry.status) && entry.plannedStart && entry.taskId)
    .sort((first, second) => {
      if (first.status === 'in_progress' && second.status !== 'in_progress') return -1;
      if (second.status === 'in_progress' && first.status !== 'in_progress') return 1;
      return new Date(first.plannedStart) - new Date(second.plannedStart);
    });
  const nextScheduledTask = scheduledEntries
    .map((entry) => openTasks.find((task) => String(task._id || task.id) === String(entry.taskId)))
    .find(Boolean);
  if (nextScheduledTask) return nextScheduledTask;

  const now = context.currentTime || context.userTime?.localTime || new Date();
  const timeZone = context.userTime?.timezone || 'UTC';
  return [...openTasks].sort((firstTask, secondTask) => {
    const firstScore = calculateTaskScore(firstTask, { now, timeZone }).R_i;
    const secondScore = calculateTaskScore(secondTask, { now, timeZone }).R_i;
    return secondScore - firstScore
      || (Number(firstTask.estimatedDurationMinutes) || Infinity) - (Number(secondTask.estimatedDurationMinutes) || Infinity)
      || String(firstTask._id || firstTask.title).localeCompare(String(secondTask._id || secondTask.title));
  })[0];
};

const findScheduleEntryForTask = (context, taskId) => (context.schedule?.entries || [])
  .filter((entry) => ['planned', 'in_progress'].includes(entry.status) && entry.plannedStart && String(entry.taskId) === String(taskId))
  .sort((first, second) => new Date(first.plannedStart) - new Date(second.plannedStart))[0];

const getScheduledFor = (context, taskId) => {
  const entry = findScheduleEntryForTask(context, taskId);
  if (!entry) return null;
  const timeZone = context.schedule?.timeZone || context.availability?.timezone || context.userTime?.timezone || 'UTC';
  const start = new Date(entry.plannedStart);
  if (Number.isNaN(start.getTime())) return null;
  try {
    return {
      date: new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', timeZone }).format(start),
      time: new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(start),
      timeZone,
    };
  } catch {
    return null;
  }
};

const getUserReferenceTime = ({ userTime } = {}) => {
  const parsedTime = userTime?.localTime ? new Date(userTime.localTime).getTime() : NaN;
  return Number.isNaN(parsedTime) ? Date.now() : parsedTime;
};

const fallbackNextAction = (context = {}) => {
  const { events = [], tasks = [] } = context;
  const task = pickFallbackTask(tasks, context);
  const referenceTime = getUserReferenceTime(context);
  const nextEvent = [...events]
    .filter((event) => new Date(event.date).getTime() >= referenceTime)
    .sort((firstEvent, secondEvent) => new Date(firstEvent.date) - new Date(secondEvent.date))[0];

  if (!task) {
    return {
      action: nextEvent
        ? 'Перегляньте найближчу подію і залиште перед нею короткий буфер.'
        : 'Додайте одну конкретну задачу на сьогодні, щоб день мав точку старту.',
      focusMinutes: 15,
      reason: nextEvent
        ? `Найближча подія: ${nextEvent.title}. Варто підготуватися без поспіху.`
        : 'Зараз немає відкритих задач, тому найкраща дія — сформулювати наступний крок.',
      taskId: null,
      title: nextEvent ? 'Підготуватися до події' : 'Створити перший крок',
    };
  }

  return {
    action: `Почніть із задачі “${task.title}”.`,
    focusMinutes: Math.min(60, Math.max(5, Number(task.estimatedDurationMinutes) || (task.priority === 'high' ? 25 : 15))),
    reason: `Рекомендація враховує рейтинг задачі, пріоритет ${task.priority || 'medium'}, важливість ${task.importance ?? 3}/5${task.deadline ? ' та дедлайн' : ''}${task.preferredTimeWindow ? ` і бажаний час ${task.preferredTimeWindow.startTime}–${task.preferredTimeWindow.endTime}` : ''}.`,
    taskId: task._id || null,
    title: task.title,
    scheduledFor: getScheduledFor(context, task._id || task.id),
  };
};

const hasTimeClaim = (value) => /\b(?:[01]?\d|2[0-3]):[0-5]\d\b|\b(?:о|об)\s*(?:[01]?\d|2[0-3])(?:\s*(?:год|ранку|дня|вечора))?/iu.test(value);

export const sanitizeNextAction = (recommendation, context) => {
  if (!recommendation?.title || !recommendation?.action || !recommendation?.reason) {
    return fallbackNextAction(context);
  }

  const scheduledTasks = (context.schedule?.entries || [])
    .filter((entry) => ['planned', 'in_progress'].includes(entry.status) && entry.plannedStart && entry.taskId);
  const scheduledTask = scheduledTasks.length ? pickFallbackTask(context.tasks || [], context) : null;
  if (scheduledTask && String(recommendation.taskId || '') !== String(scheduledTask._id || scheduledTask.id || '')) {
    return fallbackNextAction(context);
  }
  if ([recommendation.title, recommendation.action, recommendation.reason].some((value) => typeof value === 'string' && hasTimeClaim(value))) {
    return fallbackNextAction(context);
  }

  const focusMinutes = Number(recommendation.focusMinutes);
  const knownTaskIds = new Set((context.tasks || []).map((task) => String(task._id || task.id)));
  const taskId = recommendation.taskId ? String(recommendation.taskId) : null;

  return {
    action: String(recommendation.action).trim(),
    focusMinutes: Number.isFinite(focusMinutes)
      ? Math.min(Math.max(Math.round(focusMinutes), 5), 60)
      : 25,
    reason: String(recommendation.reason).trim(),
    taskId: taskId && knownTaskIds.has(taskId) ? taskId : null,
    title: String(recommendation.title).trim(),
    scheduledFor: taskId ? getScheduledFor(context, taskId) : null,
  };
};

export const buildScheduleExplanationFallback = (context = {}) => {
  const scheduled = [...(context.scheduled || [])].sort((a, b) => new Date(a.start) - new Date(b.start));
  const unscheduled = context.unscheduled || [];
  const firstTasks = scheduled.filter((task) => task.status !== 'completed').slice(0, 3);
  const taskExplanations = scheduled.map((task) => {
    const factors = [];
    if (task.priority === 'high') factors.push('\u043c\u0430\u0454 \u0432\u0438\u0441\u043e\u043a\u0438\u0439 \u0437\u0430\u0434\u0430\u043d\u0438\u0439 \u043f\u0440\u0456\u043e\u0440\u0438\u0442\u0435\u0442');
    if (Number(task.importance) >= 4) factors.push('\u043c\u0430\u0454 \u0432\u0438\u0441\u043e\u043a\u0443 \u0432\u0430\u0436\u043b\u0438\u0432\u0456\u0441\u0442\u044c');
    if (task.scoreComponents?.D_i >= 0.7 || (task.deadline && new Date(task.deadline) <= new Date(task.end))) factors.push('\u043d\u0430\u0431\u043b\u0438\u0436\u0435\u043d\u043d\u044f \u0434\u0435\u0434\u043b\u0430\u0439\u043d\u0443 \u043f\u0456\u0434\u0432\u0438\u0449\u0438\u043b\u043e \u0442\u0435\u0440\u043c\u0456\u043d\u043e\u0432\u0456\u0441\u0442\u044c');
    if (task.preferredTimeWindow && task.scoreComponents?.T_i >= 0.7) factors.push(`\u0431\u0430\u0436\u0430\u043d\u0438\u0439 \u0456\u043d\u0442\u0435\u0440\u0432\u0430\u043b ${task.preferredTimeWindow.startTime}\u2013${task.preferredTimeWindow.endTime} \u0432\u043f\u043b\u0438\u043d\u0443\u0432 \u043d\u0430 \u0432\u0438\u0431\u0456\u0440 \u0447\u0430\u0441\u0443`);
    const explanation = factors.length
      ? `\u0417\u0430\u0434\u0430\u0447\u0443 \u00ab${task.title}\u00bb \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u043e \u0437 \u0443\u0440\u0430\u0445\u0443\u0432\u0430\u043d\u043d\u044f\u043c \u0442\u043e\u0433\u043e, \u0449\u043e ${factors.join(' \u0442\u0430 \u0449\u043e ')}.`
      : `\u0417\u0430\u0434\u0430\u0447\u0443 \u00ab${task.title}\u00bb \u0440\u043e\u0437\u043c\u0456\u0449\u0435\u043d\u043e \u0443 \u0432\u0456\u043b\u044c\u043d\u043e\u043c\u0443 \u0447\u0430\u0441\u0456 \u0437\u0433\u0456\u0434\u043d\u043e \u0437 \u0457\u0457 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u043c \u0456 \u0442\u0440\u0438\u0432\u0430\u043b\u0456\u0441\u0442\u044e.`;
    return { taskId: task.taskId, explanation };
  });
  const deadlineRisks = (context.deadlineRisks || []).map((risk) => ({
    taskId: risk.taskId,
    message: risk.kind === 'already_overdue'
      ? `\u0414\u0435\u0434\u043b\u0430\u0439\u043d \u0437\u0430\u0434\u0430\u0447\u0456 \u00ab${risk.title}\u00bb \u0443\u0436\u0435 \u043c\u0438\u043d\u0443\u0432.`
      : risk.kind === 'planned_after_deadline'
        ? `\u0417\u0430\u0434\u0430\u0447\u0443 \u00ab${risk.title}\u00bb \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u043e \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u0438 \u043f\u0456\u0441\u043b\u044f \u0434\u0435\u0434\u043b\u0430\u0439\u043d\u0443.`
        : `\u0414\u0435\u0434\u043b\u0430\u0439\u043d \u0437\u0430\u0434\u0430\u0447\u0456 \u00ab${risk.title}\u00bb \u043d\u0430\u0441\u0442\u0430\u0454 \u0441\u044c\u043e\u0433\u043e\u0434\u043d\u0456, \u0430\u043b\u0435 \u0457\u0457 \u043d\u0435 \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u043e.`,
  }));
  const reasonText = {
    insufficient_time: '\u0431\u0440\u0430\u043a\u0443\u0432\u0430\u043b\u043e \u0432\u0456\u043b\u044c\u043d\u043e\u0433\u043e \u0447\u0430\u0441\u0443',
    deadline_conflict: '\u0457\u0457 \u043d\u0435 \u0432\u0434\u0430\u043b\u043e\u0441\u044f \u043f\u043e\u0432\u043d\u0456\u0441\u0442\u044e \u0440\u043e\u0437\u043c\u0456\u0441\u0442\u0438\u0442\u0438 \u0434\u043e \u0434\u0435\u0434\u043b\u0430\u0439\u043d\u0443',
    outside_working_hours: '\u0432\u043e\u043d\u0430 \u043d\u0435 \u0432\u043c\u0456\u0449\u0430\u043b\u0430\u0441\u044f \u0443 \u0440\u043e\u0431\u043e\u0447\u0438\u0439 \u0447\u0430\u0441',
    preferred_window_conflict: '\u0431\u0430\u0436\u0430\u043d\u0438\u0439 \u0447\u0430\u0441\u043e\u0432\u0438\u0439 \u0456\u043d\u0442\u0435\u0440\u0432\u0430\u043b \u0431\u0443\u0432 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0438\u0439',
  };
  return {
    source: 'fallback',
    summary: scheduled.length
      ? `\u0423 \u0437\u0431\u0435\u0440\u0435\u0436\u0435\u043d\u043e\u043c\u0443 \u0440\u043e\u0437\u043a\u043b\u0430\u0434\u0456 ${scheduled.length} \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u0438\u0445 \u0456 ${unscheduled.length} \u043d\u0435\u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u0438\u0445 \u0437\u0430\u0434\u0430\u0447.`
      : `\u041d\u0430 ${context.date || '\u0446\u0435\u0439 \u0434\u0435\u043d\u044c'} \u043d\u0435\u043c\u0430\u0454 \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u0438\u0445 \u0437\u0430\u0434\u0430\u0447.`,
    taskExplanations,
    unscheduledExplanations: unscheduled.map((task) => ({
      taskId: task.taskId,
      explanation: `\u0417\u0430\u0434\u0430\u0447\u0443 \u00ab${task.title}\u00bb \u043d\u0435 \u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u043e, \u043e\u0441\u043a\u0456\u043b\u044c\u043a\u0438 ${reasonText[task.reason] || '\u043d\u0435 \u0437\u043d\u0430\u0439\u0448\u043b\u043e\u0441\u044f \u0432\u0456\u043b\u044c\u043d\u043e\u0433\u043e \u0456\u043d\u0442\u0435\u0440\u0432\u0430\u043b\u0443'}.`,
    })),
    deadlineRisks,
    recommendations: firstTasks.length
      ? firstTasks.map((task) => ({ taskId: task.taskId, text: `\u0420\u0435\u043a\u043e\u043c\u0435\u043d\u0434\u0443\u0454\u0442\u044c\u0441\u044f \u043f\u043e\u0447\u0430\u0442\u0438 \u0437 \u0437\u0430\u0434\u0430\u0447\u0456 \u00ab${task.title}\u00bb \u0437\u0433\u0456\u0434\u043d\u043e \u0437 \u043f\u043e\u0440\u044f\u0434\u043a\u043e\u043c \u0443 \u0440\u043e\u0437\u043a\u043b\u0430\u0434\u0456.` }))
      : [{ taskId: null, text: '\u041f\u0435\u0440\u0435\u0433\u043b\u044f\u043d\u044c\u0442\u0435 \u043d\u0435\u0437\u0430\u043f\u043b\u0430\u043d\u043e\u0432\u0430\u043d\u0456 \u0437\u0430\u0434\u0430\u0447\u0456 \u0442\u0430 \u0437\u0430 \u043f\u043e\u0442\u0440\u0435\u0431\u0438 \u0441\u043a\u043e\u0440\u0438\u0433\u0443\u0439\u0442\u0435 \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0456\u0441\u0442\u044c \u0430\u0431\u043e \u0434\u0435\u0434\u043b\u0430\u0439\u043d\u0438.' }],
  };
};

const hasCyrillic = (value) => /\p{Script=Cyrillic}/u.test(value);
const hasClockTime = (value) => /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/.test(value);

export const sanitizeScheduleExplanation = (value, context) => {
  const fallback = buildScheduleExplanationFallback(context);
  if (!value || typeof value.summary !== 'string') return fallback;
  const cleanItems = (items, fallbackItems) => {
    if (!Array.isArray(items)) return fallbackItems;
    const byId = new Map(items.filter((item) => typeof item?.explanation === 'string' && !hasClockTime(item.explanation))
      .map((item) => [String(item.taskId), item.explanation.trim()]));
    return fallbackItems.map((item) => {
      const candidate = byId.get(String(item.taskId));
      return { ...item, explanation: candidate && hasCyrillic(candidate) ? candidate : item.explanation };
    });
  };
  const recommendedOrder = (context.scheduled || []).filter((task) => task.status !== 'completed').slice(0, 3);
  const allowedRecommendationIds = new Set(recommendedOrder.map((task) => String(task.taskId)));
  const recommendationById = new Map((Array.isArray(value.recommendations) ? value.recommendations : [])
    .filter((item) => allowedRecommendationIds.has(String(item?.taskId)) && typeof item?.text === 'string' && hasCyrillic(item.text) && !hasClockTime(item.text))
    .map((item) => [String(item.taskId), item.text.trim()]));
  const recommendations = recommendedOrder.map((task) => ({
    taskId: String(task.taskId),
    text: recommendationById.get(String(task.taskId)) || fallback.recommendations.find((item) => item.taskId === String(task.taskId))?.text,
  }));
  return {
    source: 'ai',
    summary: hasCyrillic(value.summary) && !hasClockTime(value.summary) ? value.summary.trim() : fallback.summary,
    taskExplanations: cleanItems(value.taskExplanations, fallback.taskExplanations),
    unscheduledExplanations: cleanItems(value.unscheduledExplanations, fallback.unscheduledExplanations),
    deadlineRisks: fallback.deadlineRisks,
    recommendations: recommendations.length ? recommendations : fallback.recommendations,
  };
};


export const generateScheduleExplanationWithAI = async (context) => {
  const operation = 'explain-schedule';
  try {
    const prompt = `You explain an already-generated DailyFlow schedule in Ukrainian. Every displayed sentence must be Ukrainian, including recommendations. The schedule below was produced by a deterministic scheduling engine. You must not change, reorder, add, remove, or propose new placements. Explain the given placements, ratings, priority, importance, estimated duration, preferred time window and deadline influence; explain unscheduled reasons; call out only the supplied deadline risks; recommend the already-scheduled tasks in their exact existing order, following the given order. Times in the data are ISO instants; localStart and localEnd are already converted to the user's time zone (${context.timeZone}). Never derive or mention clock times in your prose; the interface shows the authoritative local times separately. Do not invent facts. Return only JSON with keys summary (string), taskExplanations (array of {taskId, explanation}), unscheduledExplanations (array of {taskId, explanation}), recommendations (array of {taskId, text}); use only the first three not-completed scheduled task IDs and preserve their order.\n${JSON.stringify(context)}`;
    const text = await generateJson({ operation, prompt });
    if (!text) return buildScheduleExplanationFallback(context);
    const parsed = parseJson(text);
    if (!parsed) return buildScheduleExplanationFallback(context);
    return sanitizeScheduleExplanation(parsed, context);
  } catch (error) {
    warnAI(`${operation}: request failed, using local explanation`, { error: error.message });
    return buildScheduleExplanationFallback(context);
  }
};

export const generateDailySummaryWithAI = async (context) => {
  const operation = 'daily-summary';

  try {
    const prompt = `Ти лаконічний український помічник продуктивності.
${buildTimeInstruction(context.userTime)}

Ураховуй відкриті задачі, deadlines, тривалість, важливість, пріоритет і бажаний час, якщо ці поля присутні; не вважай відсутню тривалість нульовою. Ураховуй події та їхню тривалість, часовий пояс і робочі налаштування з availability. Якщо є збережений schedule, узгодь рекомендацію з його найближчими невиконаними слотами. Не змінюй дані та не вигадуй вільні часові слоти.

На основі JSON створи короткий підсумок дня:
${JSON.stringify(context)}

Поверни тільки JSON-об'єкт без markdown:
{
  "summary": "одне коротке речення",
  "advice": "одна практична порада"
}`;

    const text = await generateJson({ operation, prompt });

    if (!text) {
      logAI(`${operation}: local fallback returned`, {
        reason: 'missing_api_key',
      });
      return fallbackDailySummary(context);
    }

    const parsedSummary = parseJson(text);

    if (!parsedSummary) {
      warnAI(`${operation}: invalid JSON from Gemini, using local fallback`, {
        preview: text.slice(0, 160),
      });
      return fallbackDailySummary(context);
    }

    const summary = sanitizeSummary(parsedSummary, context);
    logAI(`${operation}: summary ready`, {
      source: 'gemini',
    });

    return summary;
  } catch (error) {
    warnAI(`${operation}: Gemini request failed, using local fallback`, {
      error: error.message,
    });
    return fallbackDailySummary(context);
  }
};

export const generateNextActionWithAI = async (context) => {
  const operation = 'next-action';

  try {
    const prompt = `Ти український AI-помічник DailyFlow. На основі задач і подій обери одну найкращу дію, яку користувачу варто зробити зараз.
${buildTimeInstruction(context.userTime)}

Відповідай коротко, практично, без мотиваційної води. Обираючи задачу, врахуй її дедлайн, інтегральний рейтинг з priority/importance/urgency/time factor, оцінену тривалість та бажаний інтервал. Ураховуй часовий пояс, робочі години, робочі дні й тривалість подій з availability. Якщо збережений schedule містить невиконані задачі, рекомендуй найближчу за розкладом; не пропонуй інший час і не видавай рекомендацію за перепланування.
Контекст:
${JSON.stringify(context)}

Поверни тільки JSON-об'єкт без markdown:
{
  "title": "коротка назва рекомендації",
  "action": "одна конкретна дія",
  "reason": "коротке пояснення чому саме це",
  "focusMinutes": 15,
  "taskId": "id задачі, якщо рекомендація прив'язана до задачі, інакше null"
}`;

    const text = await generateJson({ operation, prompt });

    if (!text) {
      logAI(`${operation}: local fallback returned`, {
        reason: 'missing_api_key',
      });
      return fallbackNextAction(context);
    }

    const parsedRecommendation = parseJson(text);

    if (!parsedRecommendation) {
      warnAI(`${operation}: invalid JSON from Gemini, using local fallback`, {
        preview: text.slice(0, 160),
      });
      return fallbackNextAction(context);
    }

    const recommendation = sanitizeNextAction(parsedRecommendation, context);
    logAI(`${operation}: recommendation ready`, {
      source: 'gemini',
    });

    return recommendation;
  } catch (error) {
    warnAI(`${operation}: Gemini request failed, using local fallback`, {
      error: error.message,
    });
    return fallbackNextAction(context);
  }
};

const fallbackAssistantReply = ({ message, context }) => {
  const openTasks = (context.tasks || []).filter((task) => !task.completed);
  const nextTask = pickFallbackTask(context.tasks || [], context);

  if (!openTasks.length) {
    return {
      reply:
        'Зараз немає відкритих задач. Додайте одну конкретну задачу або попросіть мене розбити ціль на кроки.',
    };
  }

  return {
    reply: `Я бачу ${openTasks.length} відкритих задач. Почніть із "${nextTask?.title || openTasks[0].title}", а потім поверніться до запиту: ${message}`,
  };
};

export const generateAssistantReplyWithAI = async ({ context, message }) => {
  const operation = 'assistant-command';

  try {
    const prompt = `Ти український AI-помічник DailyFlow. Відповідай коротко і практично. Коли радитимеш задачу, враховуй priority, importance, deadline, estimatedDurationMinutes та preferredTimeWindow, якщо вони задані. Події блокують час згідно з датою і durationMinutes. Не змінюй і не генеруй розклад: це робить детермінований scheduling engine.
${buildTimeInstruction(context.userTime)}

Користувач може просити перепланувати день, пояснити що робити далі, знайти ризики або розбити роботу.
Контекст:
${JSON.stringify(context)}

Запит користувача:
${message}

Поверни тільки JSON-об'єкт без markdown:
{
  "reply": "коротка корисна відповідь українською"
}`;

    const text = await generateJson({ operation, prompt });

    if (!text) {
      return fallbackAssistantReply({ context, message });
    }

    const parsedReply = parseJson(text);

    if (!parsedReply?.reply) {
      return fallbackAssistantReply({ context, message });
    }

    return {
      reply: String(parsedReply.reply).trim(),
    };
  } catch (error) {
    warnAI(`${operation}: Gemini request failed, using local fallback`, {
      error: error.message,
    });
    return fallbackAssistantReply({ context, message });
  }
};
