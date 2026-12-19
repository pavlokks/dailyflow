import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { calculateTaskScore } from '../services/priorityScorer.js';
import { buildSchedule, getFreeIntervals } from '../services/scheduling/scheduleEngine.js';

export const DEFAULT_SIZES = [10, 25, 50, 100, 250, 500];
export const SCENARIOS = ['ample_time', 'limited_time', 'many_fixed_events', 'close_deadlines', 'mixed_priorities_durations'];
export const EXPERIMENT_NOW = new Date('2026-11-02T07:30:00.000Z');
export const EXPERIMENT_DATE = '2026-11-02';

const priorityRank = { low: 1, medium: 2, high: 3 };
const MINUTE = 60_000;

const seededRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const randomInt = (random, min, max) => min + Math.floor(random() * (max - min + 1));

const eventAt = (hour, minute, durationMinutes, index) => ({
  _id: `event-${index}`,
  title: `Fixed event ${index + 1}`,
  date: new Date(Date.UTC(2026, 10, 2, hour, minute)),
  durationMinutes,
});

const scenarioConfig = (scenario) => {
  const base = {
    timeZone: 'UTC', workingDays: [1, 2, 3, 4, 5],
    workingHours: { startTime: '09:00', endTime: '18:00' }, fixedEvents: [],
  };
  if (scenario === 'ample_time') return {
    ...base, workingHours: { startTime: '08:00', endTime: '20:00' },
    fixedEvents: [eventAt(12, 0, 45, 0)],
  };
  if (scenario === 'limited_time') return {
    ...base, workingHours: { startTime: '09:00', endTime: '13:00' },
    fixedEvents: [eventAt(11, 0, 30, 0)],
  };
  if (scenario === 'many_fixed_events') return {
    ...base, fixedEvents: [
      eventAt(9, 30, 40, 0), eventAt(10, 45, 35, 1), eventAt(12, 0, 55, 2),
      eventAt(14, 0, 40, 3), eventAt(15, 15, 50, 4), eventAt(16, 30, 35, 5),
    ],
  };
  if (scenario === 'close_deadlines') return base;
  if (scenario === 'mixed_priorities_durations') return base;
  throw new RangeError(`Unknown scenario: ${scenario}`);
};

export const createSyntheticDataset = ({ size, scenario, seed = 20261102 }) => {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('size must be a positive integer');
  const config = scenarioConfig(scenario);
  const random = seededRandom(seed);
  const priorities = ['low', 'medium', 'high'];
  const tasks = Array.from({ length: size }, (_, index) => {
    const deadlineHours = scenario === 'close_deadlines'
      ? randomInt(random, 1, 6)
      : randomInt(random, 2, 96);
    const hasPreferredWindow = random() < 0.45;
    const preferredStartHour = randomInt(random, 9, 15);
    const preferredTimeWindow = hasPreferredWindow
      ? { startTime: `${String(preferredStartHour).padStart(2, '0')}:00`, endTime: `${String(Math.min(18, preferredStartHour + randomInt(random, 1, 3))).padStart(2, '0')}:00` }
      : undefined;
    return {
      _id: `task-${String(index + 1).padStart(4, '0')}`,
      title: `Synthetic task ${index + 1}`,
      priority: priorities[randomInt(random, 0, priorities.length - 1)],
      importance: randomInt(random, 1, 5),
      estimatedDurationMinutes: randomInt(random, 15, 180),
      deadline: new Date(EXPERIMENT_NOW.getTime() + deadlineHours * 60 * MINUTE),
      ...(preferredTimeWindow ? { preferredTimeWindow } : {}),
    };
  });
  return {
    scenario, seed, size, now: new Date(EXPERIMENT_NOW), date: EXPERIMENT_DATE,
    ...config, tasks,
  };
};

const rankFor = (task, dataset) => calculateTaskScore(task, {
  now: dataset.now, timeZone: dataset.timeZone,
}).R_i;

const scheduleBySorting = (dataset, algorithm) => {
  const ratingById = new Map(dataset.tasks.map((task) => [String(task._id), rankFor(task, dataset)]));
  const tasks = [...dataset.tasks].sort((first, second) => {
    if (algorithm === 'priority_sort') {
      return priorityRank[second.priority] - priorityRank[first.priority]
        || String(first._id).localeCompare(String(second._id));
    }
    return ratingById.get(String(second._id)) - ratingById.get(String(first._id))
      || String(first._id).localeCompare(String(second._id));
  });
  let freeIntervals = getFreeIntervals(dataset);
  const scheduled = [];
  const unscheduled = [];
  for (const task of tasks) {
    const durationMs = task.estimatedDurationMinutes * MINUTE;
    const deadline = task.deadline == null ? null : new Date(task.deadline).getTime();
    let placement = null;
    for (const interval of freeIntervals) {
      const start = interval.start.getTime();
      const end = start + durationMs;
      if (end <= interval.end.getTime() && (deadline == null || end <= deadline)) {
        placement = { start, end };
        break;
      }
    }
    if (!placement) {
      unscheduled.push({ taskId: String(task._id), reason: deadline !== null && deadline <= dataset.now.getTime() ? 'deadline_conflict' : 'insufficient_time' });
      continue;
    }
    scheduled.push({ taskId: String(task._id), start: new Date(placement.start), end: new Date(placement.end) });
    freeIntervals = freeIntervals.flatMap((interval) => {
      const start = interval.start.getTime();
      const end = interval.end.getTime();
      if (placement.end <= start || placement.start >= end) return [interval];
      const remaining = [];
      if (start < placement.start) remaining.push({ start: interval.start, end: new Date(placement.start) });
      if (placement.end < end) remaining.push({ start: new Date(placement.end), end: interval.end });
      return remaining;
    });
  }
  return { scheduled, unscheduled };
};

const runAlgorithm = (dataset, algorithm) => {
  if (algorithm === 'priority_sort' || algorithm === 'rating_sort') return scheduleBySorting(dataset, algorithm);
  if (algorithm === 'full_scheduling_engine') {
    const result = buildSchedule(dataset);
    return { scheduled: result.scheduled, unscheduled: result.unscheduled };
  }
  throw new RangeError(`Unknown algorithm: ${algorithm}`);
};

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export const calculateMetrics = (dataset, result, runtimeMs) => {
  const taskById = new Map(dataset.tasks.map((task) => [String(task._id), task]));
  const scoreById = new Map(dataset.tasks.map((task) => [String(task._id), rankFor(task, dataset)]));
  const scheduledIds = new Set(result.scheduled.map((task) => String(task.taskId)));
  const workEnd = new Date(`${dataset.date}T${dataset.workingHours.endTime}:00.000Z`).getTime();
  const tasksMeetingDeadline = result.scheduled.filter((entry) => {
    const task = taskById.get(String(entry.taskId));
    return !task?.deadline || new Date(entry.end).getTime() <= new Date(task.deadline).getTime();
  }).length;
  const lateIds = new Set(result.scheduled.filter((entry) => {
    const deadline = taskById.get(String(entry.taskId))?.deadline;
    return deadline && new Date(entry.end).getTime() > new Date(deadline).getTime();
  }).map((entry) => String(entry.taskId)));
  for (const task of dataset.tasks) {
    if (task.deadline && new Date(task.deadline).getTime() <= workEnd && !scheduledIds.has(String(task._id))) lateIds.add(String(task._id));
  }
  const availableMinutes = getFreeIntervals(dataset).reduce((sum, interval) => sum + (interval.end - interval.start) / MINUTE, 0);
  const scheduledMinutes = result.scheduled.reduce((sum, entry) => sum + (entry.durationMinutes ?? (new Date(entry.end) - new Date(entry.start)) / MINUTE), 0);
  return {
    tasksMeetingDeadline,
    totalRatingOfScheduledTasks: Number(result.scheduled.reduce((sum, entry) => sum + (scoreById.get(String(entry.taskId)) || 0), 0).toFixed(6)),
    availableTimeUtilization: availableMinutes ? Number((scheduledMinutes / availableMinutes).toFixed(6)) : 0,
    overdueTasks: lateIds.size,
    runtimeMs: Number(runtimeMs.toFixed(6)),
    scheduledTasks: result.scheduled.length,
    scheduledMinutes,
    availableMinutes,
  };
};

export const benchmarkDataset = (dataset, { repetitions = 7 } = {}) => {
  if (!Number.isInteger(repetitions) || repetitions < 1) throw new RangeError('repetitions must be a positive integer');
  const algorithms = ['priority_sort', 'rating_sort', 'full_scheduling_engine'];
  return algorithms.map((algorithm) => {
    runAlgorithm(dataset, algorithm); // warm-up is excluded from the measured median
    const runtimes = [];
    let result;
    for (let iteration = 0; iteration < repetitions; iteration += 1) {
      const startedAt = performance.now();
      result = runAlgorithm(dataset, algorithm);
      runtimes.push(performance.now() - startedAt);
    }
    const runtimeMs = median(runtimes);
    return {
      scenario: dataset.scenario, seed: dataset.seed, taskCount: dataset.size,
      algorithm, metrics: calculateMetrics(dataset, result, runtimeMs),
    };
  });
};

export const runExperiment = ({ sizes = DEFAULT_SIZES, scenarios = SCENARIOS, repetitions = 7, seed = 20261102 } = {}) => {
  const results = [];
  for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex += 1) {
    for (const size of sizes) {
      const datasetSeed = seed + scenarioIndex * 100_003 + size;
      const dataset = createSyntheticDataset({ size, scenario: scenarios[scenarioIndex], seed: datasetSeed });
      results.push(...benchmarkDataset(dataset, { repetitions }));
    }
  }
  return {
    metadata: {
      seed, date: EXPERIMENT_DATE, timeZone: 'UTC', repetitions,
      sizes, scenarios, algorithms: ['priority_sort', 'rating_sort', 'full_scheduling_engine'],
      generatedAt: new Date().toISOString(),
    },
    results,
  };
};

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  const outputPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'results', 'benchmark-results.json');
  const report = runExperiment();
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${report.results.length} experiment rows to ${outputPath}`);
}
