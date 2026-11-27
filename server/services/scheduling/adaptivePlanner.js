const overlaps = (startA, endA, startB, endB) => startA < endB && endA > startB;

export const getChangedEventIntervals = (previousEvents = [], currentEvents = []) => {
  const previousById = new Map(previousEvents.map((event) => [String(event.eventId ?? event._id), event]));
  const currentById = new Map(currentEvents.map((event) => [String(event.eventId ?? event._id), event]));
  const changed = [];
  for (const [id, previous] of previousById) {
    const current = currentById.get(id);
    if (!current || new Date(previous.start ?? previous.date).getTime() !== new Date(current.start ?? current.date).getTime() || new Date(previous.end).getTime() !== new Date(current.end).getTime()) {
      changed.push({ start: new Date(previous.start ?? previous.date).getTime(), end: new Date(previous.end).getTime() });
      if (current) changed.push({ start: new Date(current.start ?? current.date).getTime(), end: new Date(current.end).getTime() });
    }
  }
  for (const [id, current] of currentById) {
    if (!previousById.has(id)) changed.push({ start: new Date(current.start ?? current.date).getTime(), end: new Date(current.end).getTime() });
  }
  return changed;
};

export const selectAffectedTaskIds = ({
  entries = [], tasks = [], trigger = 'manual', completedTaskId,
  actualEnd = new Date(), now = new Date(), changedEventIntervals = [],
} = {}) => {
  const affected = new Set();
  const completionTime = new Date(actualEnd).getTime();
  const entryByTaskId = new Map(entries.map((entry) => [String(entry.taskId), entry]));

  if (trigger === 'task_finished_early') {
    for (const entry of entries) if (entry.status === 'planned' && new Date(entry.plannedStart) >= completionTime && String(entry.taskId) !== String(completedTaskId)) affected.add(String(entry.taskId));
  }
  if (trigger === 'task_finished_late') {
    for (const entry of entries) if (entry.status === 'planned' && String(entry.taskId) !== String(completedTaskId) && new Date(entry.plannedStart) < completionTime) affected.add(String(entry.taskId));
  }
  for (const entry of entries) {
    if (entry.status === 'planned' && String(entry.taskId) !== String(completedTaskId) && new Date(entry.plannedStart) <= new Date(now)) affected.add(String(entry.taskId));
    if (entry.status !== 'planned' || !entry.plannedStart || !entry.plannedEnd) continue;
    if (changedEventIntervals.some((range) => overlaps(new Date(entry.plannedStart).getTime(), new Date(entry.plannedEnd).getTime(), range.start, range.end))) affected.add(String(entry.taskId));
  }
  for (const task of tasks) {
    const id = String(task._id ?? task.id);
    const existing = entryByTaskId.get(id);
    if (!task.completed && task.deletedAt == null && (!existing || existing.status === 'unscheduled')) affected.add(id);
  }
  for (const entry of entries) {
    if (entry.status !== 'cancelled' || !entry.plannedStart) continue;
    for (const later of entries) if (later.status === 'planned' && new Date(later.plannedStart) >= new Date(entry.plannedStart)) affected.add(String(later.taskId));
  }
  return affected;
};
