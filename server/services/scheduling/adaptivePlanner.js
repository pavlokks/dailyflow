const overlaps = (startA, endA, startB, endB) => startA < endB && endA > startB;

export const reconcileTaskCompletionEntries = (entries = [], tasks = [], { now = new Date() } = {}) => {
  const taskById = new Map(tasks.map((task) => [String(task._id ?? task.id), task]));
  const reopenedTaskIds = new Set();
  const newlyCompleted = [];
  for (const entry of entries) {
    const task = taskById.get(String(entry.taskId));
    if (!task) continue;
    if (task.completed && entry.status !== 'completed') {
      entry.status = 'completed';
      if (entry.plannedStart && entry.plannedEnd) {
        const completedAt = new Date(now);
        const plannedStart = new Date(entry.plannedStart);
        entry.actualStart = entry.actualStart || (completedAt < plannedStart ? completedAt : plannedStart);
        entry.actualEnd = completedAt;
        entry.actualDurationMinutes = Math.max(1, Math.round((completedAt - entry.actualStart) / 60_000));
        newlyCompleted.push({ taskId: String(entry.taskId), actualEnd: completedAt, plannedEnd: new Date(entry.plannedEnd) });
      }
    } else if (!task.completed && entry.status === 'completed') {
      entry.status = 'unscheduled';
      entry.actualStart = null;
      entry.actualEnd = null;
      entry.actualDurationMinutes = null;
      reopenedTaskIds.add(String(entry.taskId));
    }
  }
  return { reopenedTaskIds, newlyCompleted };
};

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

export const getChangedTaskIds = (entries = [], tasks = []) => {
  const activeTasks = tasks.filter((task) => task.deletedAt == null);
  const taskById = new Map(activeTasks.map((task) => [String(task._id ?? task.id), task]));
  const entryByTaskId = new Map(entries.map((entry) => [String(entry.taskId), entry]));
  const changed = new Set();

  for (const task of activeTasks) {
    const id = String(task._id ?? task.id);
    const entry = entryByTaskId.get(id);
    if (!entry) {
      if (task.completed) continue;
      changed.add(id);
      continue;
    }
    if (entry.status === 'cancelled' || Boolean(task.completed) !== (entry.status === 'completed')) {
      changed.add(id);
      continue;
    }
    if (['planned', 'unscheduled', 'in_progress'].includes(entry.status)) {
      let snapshotChanged = !entry.taskUpdatedAt;
      if (task.updatedAt && entry.taskUpdatedAt && new Date(task.updatedAt).getTime() > new Date(entry.taskUpdatedAt).getTime()) snapshotChanged = true;
      if (entry.title !== task.title || Number(entry.durationMinutes ?? 0) !== Number(task.estimatedDurationMinutes ?? 0)) snapshotChanged = true;
      const entryDeadline = entry.deadline ? new Date(entry.deadline).getTime() : null;
      const taskDeadline = task.deadline ? new Date(task.deadline).getTime() : null;
      if (entryDeadline !== taskDeadline) snapshotChanged = true;
      if (snapshotChanged) changed.add(id);
    }
  }

  for (const entry of entries) {
    if (['planned', 'unscheduled', 'in_progress'].includes(entry.status) && !taskById.has(String(entry.taskId))) changed.add(String(entry.taskId));
  }
  return changed;
};

export const hasTaskSnapshotChanges = (entries = [], tasks = []) => getChangedTaskIds(entries, tasks).size > 0;

export const selectAffectedTaskIds = ({
  entries = [], tasks = [], trigger = 'manual', completedTaskId,
  actualEnd = new Date(), now = new Date(), changedEventIntervals = [], changedTaskIds = [],
} = {}) => {
  const affected = new Set();
  const completionTime = new Date(actualEnd).getTime();
  const entryByTaskId = new Map(entries.map((entry) => [String(entry.taskId), entry]));

  if (trigger === 'manual') {
    for (const entry of entries) if (entry.status === 'planned') affected.add(String(entry.taskId));
  }
  for (const id of changedTaskIds) {
    affected.add(String(id));
    const changedEntry = entryByTaskId.get(String(id));
    if (changedEntry?.plannedStart) {
      for (const entry of entries) {
        if (entry.status === 'planned' && new Date(entry.plannedStart) >= new Date(changedEntry.plannedStart)) affected.add(String(entry.taskId));
      }
    }
  }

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
    if (!task.completed && task.deletedAt == null && (!existing || ['unscheduled', 'cancelled'].includes(existing.status))) affected.add(id);
  }
  for (const entry of entries) {
    if (entry.status !== 'cancelled' || !entry.plannedStart) continue;
    for (const later of entries) if (later.status === 'planned' && new Date(later.plannedStart) >= new Date(entry.plannedStart)) affected.add(String(later.taskId));
  }
  return affected;
};
