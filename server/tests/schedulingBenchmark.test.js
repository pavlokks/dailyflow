import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkDataset, createSyntheticDataset } from '../experiments/schedulingBenchmark.js';

test('synthetic datasets reproduce exactly from the same scenario, size and seed', () => {
  const first = createSyntheticDataset({ size: 25, scenario: 'close_deadlines', seed: 77 });
  const second = createSyntheticDataset({ size: 25, scenario: 'close_deadlines', seed: 77 });
  assert.deepEqual(first, second);
});

test('all three approaches run on one dataset and return comparable bounded metrics', () => {
  const dataset = createSyntheticDataset({ size: 10, scenario: 'many_fixed_events', seed: 91 });
  const rows = benchmarkDataset(dataset, { repetitions: 1 });
  assert.deepEqual(rows.map((row) => row.algorithm), ['priority_sort', 'rating_sort', 'full_scheduling_engine']);
  for (const row of rows) {
    assert.equal(row.taskCount, 10);
    assert.equal(row.scenario, dataset.scenario);
    assert.ok(row.metrics.tasksMeetingDeadline <= row.metrics.scheduledTasks);
    assert.ok(row.metrics.availableTimeUtilization >= 0 && row.metrics.availableTimeUtilization <= 1);
    assert.ok(row.metrics.overdueTasks >= 0);
    assert.ok(row.metrics.runtimeMs >= 0);
    assert.ok(row.metrics.totalRatingOfScheduledTasks >= 0);
  }
});
