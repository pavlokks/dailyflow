import Event from '../../models/Event.js';
import Schedule from '../../models/Schedule.js';
import Task from '../../models/Task.js';
import { buildSchedule, getFreeIntervals, localDateTimeToInstant } from './scheduleEngine.js';
import { getChangedEventIntervals, getChangedTaskIds, reconcileTaskCompletionEntries, selectAffectedTaskIds } from './adaptivePlanner.js';
import { normalizeLegacyDateOnlyDeadline } from '../../utils/zonedDateTime.js';

const localDateKey = (date, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const availabilityFor = (user) => ({
  timeZone: user.timezone || 'Europe/Kyiv',
  workingDays: user.workingDays || [1, 2, 3, 4, 5],
  workingHours: user.workingHours || { startTime: '09:00', endTime: '18:00' },
});

const loadInputs = async (userId) => Promise.all([
  Task.find({ user: userId, deletedAt: null }).lean(),
  Event.find({ user: userId, deletedAt: null }).sort({ date: 1 }).lean(),
]);

const eventSnapshots = (events) => events.map((event) => {
  const duration = Number.isInteger(event.durationMinutes) && event.durationMinutes > 0 ? event.durationMinutes : 60;
  const start = new Date(event.date);
  return { eventId: event._id, title: event.title, start, end: new Date(start.getTime() + duration * 60_000) };
});

const toEntries = (result, tasks) => {
  const byId = new Map(tasks.map((task) => [String(task._id), task]));
  return [
    ...result.scheduled.map((item) => ({
      taskId: item.taskId, taskUpdatedAt: byId.get(item.taskId)?.updatedAt || byId.get(item.taskId)?.createdAt || null,
      title: item.title, status: 'planned', plannedStart: item.start,
      plannedEnd: item.end, durationMinutes: item.durationMinutes, rating: item.rating,
      deadline: item.deadline,
      scoreComponents: item.scoreComponents,
    })),
    ...result.unscheduled.map((item) => ({
      taskId: item.taskId, taskUpdatedAt: byId.get(item.taskId)?.updatedAt || byId.get(item.taskId)?.createdAt || null,
      title: item.title || byId.get(item.taskId)?.title || 'Task',
      status: 'unscheduled', durationMinutes: byId.get(item.taskId)?.estimatedDurationMinutes ?? null,
      rating: item.rating, reason: item.reason,
    })),
  ];
};

const publicSchedule = (document) => {
  const entries = document.entries || [];
  const scheduled = entries.filter((entry) => ['planned', 'in_progress', 'completed'].includes(entry.status) && entry.plannedStart && entry.plannedEnd).map((entry) => ({
    taskId: String(entry.taskId), title: entry.title, start: entry.actualStart || entry.plannedStart, end: entry.actualEnd || entry.plannedEnd,
    durationMinutes: entry.actualDurationMinutes ?? entry.durationMinutes,
    deadline: entry.deadline == null ? null : normalizeLegacyDateOnlyDeadline(entry.deadline, document.timeZone),
    rating: entry.rating ?? 0, scoreComponents: entry.scoreComponents ?? {}, status: entry.status,
    actualStart: entry.actualStart ?? null,
  }));
  const unscheduled = entries.filter((entry) => entry.status === 'unscheduled').map((entry) => ({
    taskId: String(entry.taskId), title: entry.title, reason: entry.reason || 'insufficient_time', rating: entry.rating ?? 0,
  }));
  const dayStart = localDateTimeToInstant(document.dateKey, '00:00', document.timeZone).getTime();
  const nextDay = new Date(`${document.dateKey}T00:00:00.000Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const dayEnd = localDateTimeToInstant(nextDay.toISOString().slice(0, 10), '00:00', document.timeZone).getTime();
  const fixedEvents = (document.fixedEvents || []).filter((event) => event.start.getTime() < dayEnd && event.end.getTime() > dayStart);
  const availableMinutes = getFreeIntervals({
    date: document.dateKey,
    now: localDateTimeToInstant(document.dateKey, '00:00', document.timeZone),
    timeZone: document.timeZone,
    workingDays: document.workingDays,
    workingHours: document.workingHours,
    fixedEvents: fixedEvents.map((event) => ({
      date: event.start,
      durationMinutes: Math.max(1, Math.round((event.end - event.start) / 60_000)),
    })),
  }).reduce((sum, slot) => sum + (slot.end - slot.start) / 60_000, 0);
  return {
    schedule: {
      date: document.dateKey, timeZone: document.timeZone, scheduled, unscheduled,
      availableMinutes, scheduledMinutes: document.scheduledMinutes,
      objectiveValue: document.objectiveValue, revisions: document.revisions,
    },
    fixedEvents: fixedEvents.map((event) => ({
      _id: String(event.eventId), title: event.title, date: event.start,
      durationMinutes: Math.max(1, Math.round((event.end - event.start) / 60_000)),
    })),
  };
};

const runEngine = ({ tasks, events, user, date, now, blockingEntries = [] }) => {
  const availability = availabilityFor(user);
  const blockers = blockingEntries.filter((entry) => entry.plannedStart && entry.plannedEnd).map((entry) => ({
    date: entry.plannedStart,
    durationMinutes: Math.max(1, (entry.plannedEnd - entry.plannedStart) / 60_000),
  }));
  const result = buildSchedule({
    tasks, fixedEvents: [...events, ...blockers], capacityFixedEvents: events, now, date, ...availability,
  });
  return { result, availability };
};

const persistResult = async ({ userId, date, user, events, tasks, result, availability, preserved = [], trigger = 'generated', affectedTaskIds = [], now = new Date() }) => {
  const entries = [...preserved, ...toEntries(result, tasks)];
  const document = await Schedule.findOneAndUpdate(
    { user: userId, dateKey: date },
    {
      $set: {
        timeZone: availability.timeZone,
        workingDays: availability.workingDays,
        workingHours: availability.workingHours,
        entries,
        fixedEvents: eventSnapshots(events),
        availableMinutes: result.availableMinutes,
        scheduledMinutes: entries.filter((entry) => ['planned', 'in_progress', 'completed'].includes(entry.status)).reduce((sum, entry) => sum + Number(entry.actualDurationMinutes ?? entry.durationMinutes ?? 0), 0),
        objectiveValue: result.objectiveValue,
      },
      $push: { revisions: { $each: [{ at: now, trigger, affectedTaskIds }], $slice: -50 } },
    },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
  );
  return publicSchedule(document);
};

export const getUserSchedule = async (user, date) => {
  const key = date || localDateKey(new Date(), availabilityFor(user).timeZone);
  const document = await Schedule.findOne({ user: user._id, dateKey: key });
  if (!document) return null;
  const [tasks, events] = await loadInputs(user._id);
  const entries = document.entries || [];
  const availability = availabilityFor(user);
  const eventsChanged = getChangedEventIntervals(document.fixedEvents || [], eventSnapshots(events)).length > 0;
  const availabilityChanged = document.timeZone !== availability.timeZone
    || JSON.stringify(document.workingDays) !== JSON.stringify(availability.workingDays)
    || document.workingHours?.startTime !== availability.workingHours.startTime
    || document.workingHours?.endTime !== availability.workingHours.endTime;
  const changedTaskIds = [...getChangedTaskIds(entries, tasks)];
  if (changedTaskIds.length || eventsChanged || availabilityChanged) {
    const trigger = availabilityChanged ? 'manual' : changedTaskIds.length ? 'task_changed' : 'event_changed';
    return rescheduleUserDay(user, { date: key, trigger, changedTaskIds });
  }
  return document ? publicSchedule(document) : null;
};

export const generateUserSchedule = async (user, date, now = new Date()) => {
  const selectedDate = date || localDateKey(now, availabilityFor(user).timeZone);
  const existing = await Schedule.findOne({ user: user._id, dateKey: selectedDate });
  if (existing) return rescheduleUserDay(user, { date: selectedDate, trigger: 'manual', now });
  const [tasks, events] = await loadInputs(user._id);
  const { result, availability } = runEngine({ tasks: tasks.filter((task) => !task.completed), events, user, date: selectedDate, now });
  return persistResult({ userId: user._id, date: selectedDate, user, events, tasks, result, availability, now });
};

export const rescheduleUserDay = async (user, {
  date, trigger = 'manual', taskId, actualStart, actualEnd, changedTaskIds = [], now = new Date(),
} = {}) => {
  const selectedDate = date || localDateKey(now, availabilityFor(user).timeZone);
  let schedule = await Schedule.findOne({ user: user._id, dateKey: selectedDate });
  if (!schedule) {
    await generateUserSchedule(user, selectedDate, now);
    schedule = await Schedule.findOne({ user: user._id, dateKey: selectedDate });
  }
  const [tasks, events] = await loadInputs(user._id);
  const taskById = new Map(tasks.map((task) => [String(task._id), task]));
  const entries = (schedule.entries || []).map((entry) => entry.toObject ? entry.toObject() : { ...entry });
  const completionChanges = reconcileTaskCompletionEntries(entries, tasks, { now });
  let affected = new Set();

  if (taskId && trigger === 'task_started') {
    const entry = entries.find((item) => String(item.taskId) === String(taskId));
    if (!entry || entry.status !== 'planned') throw new Error('Planned task entry was not found.');
    entry.status = 'in_progress';
    entry.actualStart = actualStart ? new Date(actualStart) : new Date(now);
  } else if (taskId && ['task_finished_early', 'task_finished_late', 'task_completed'].includes(trigger)) {
    const entry = entries.find((item) => String(item.taskId) === String(taskId));
    const task = taskById.get(String(taskId));
    if (!entry || !task) throw new Error('Task entry was not found for this user and date.');
    task.completed = true;
    await Task.updateOne({ _id: task._id, user: user._id }, { $set: { completed: true } });
    entry.status = 'completed';
    entry.actualStart = entry.actualStart || (actualStart ? new Date(actualStart) : entry.plannedStart);
    entry.actualEnd = actualEnd ? new Date(actualEnd) : new Date(now);
    entry.actualDurationMinutes = Math.max(1, Math.round((entry.actualEnd - entry.actualStart) / 60_000));
  }

  for (const entry of entries) {
    const currentTask = taskById.get(String(entry.taskId));
    if (!currentTask || currentTask.deletedAt != null) {
      if (entry.status === 'planned' || entry.status === 'unscheduled') {
        entry.status = 'cancelled';
        if (entry.plannedStart) {
          for (const later of entries) {
            if (later.status === 'planned' && later.plannedStart >= entry.plannedStart) affected.add(String(later.taskId));
          }
        }
      }
      continue;
    }
    if (currentTask.completed && entry.status !== 'completed') entry.status = 'completed';
  }

  const oldEvents = (schedule.fixedEvents || []).map((event) => event.toObject ? event.toObject() : event);
  const currentSnapshots = eventSnapshots(events);
  const changedEventIntervals = getChangedEventIntervals(oldEvents, currentSnapshots);
  affected = selectAffectedTaskIds({ entries, tasks, trigger, completedTaskId: taskId, actualEnd: actualEnd || now, now, changedEventIntervals, changedTaskIds });
  for (const completed of completionChanges.newlyCompleted) {
    const completionTrigger = completed.actualEnd < completed.plannedEnd ? 'task_finished_early' : 'task_finished_late';
    const newlyAffected = selectAffectedTaskIds({
      entries,
      tasks,
      trigger: completionTrigger,
      completedTaskId: completed.taskId,
      actualEnd: completed.actualEnd,
      now,
      changedEventIntervals,
    });
    for (const affectedTaskId of newlyAffected) affected.add(affectedTaskId);
  }

  const preserved = entries.filter((entry) => !affected.has(String(entry.taskId)) && ['planned', 'in_progress', 'completed', 'cancelled'].includes(entry.status));
  const movingTasks = tasks.filter((task) => affected.has(String(task._id)) && !task.completed && task.deletedAt == null);
  const blockers = preserved.filter((entry) => ['planned', 'in_progress', 'completed'].includes(entry.status)).map((entry) => {
    if (entry.status !== 'completed' || !entry.actualEnd) return entry;
    return { ...entry, plannedStart: entry.actualStart || entry.plannedStart, plannedEnd: entry.actualEnd };
  });
  const planningNow = trigger === 'task_finished_early' && taskId
    ? new Date(actualEnd || now)
    : new Date(now);
  const { result, availability } = runEngine({ tasks: movingTasks, events, user, date: selectedDate, now: planningNow, blockingEntries: blockers });
  return persistResult({
    userId: user._id, date: selectedDate, user, events, tasks: movingTasks, result, availability,
    preserved, now: new Date(now), trigger, affectedTaskIds: [...affected],
  });
};
