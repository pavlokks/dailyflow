# Daily schedule engine

`buildSchedule` is a deterministic, single-day greedy heuristic. It does not claim to find a global optimum.

## Mathematical formulation

For each eligible task `i`, `p_i` is its estimated duration in minutes, `d_i` its deadline, and `R_i` its normalized score from `priorityScorer`. A binary decision `x_i` is 1 when the task is scheduled. Fixed events and working-time boundaries are immutable intervals. Every scheduled task occupies one contiguous interval of length exactly `p_i`.

The plan is evaluated by:

```text
maximize Σ(R_i * x_i) - λ * Σ(L_i)
```

`λ` defaults to `0.5` and is configurable. `L_i` is normalized to `[0, 1]`: it is `1` for an unplanned task whose deadline has passed or falls no later than the end of the selected workday, and `0` otherwise. A task that does not fit today but has a later deadline is not penalized as a missed deadline. The engine treats deadlines as hard feasibility constraints: a block ending after `d_i` is not assigned.

Constraints enforced by construction:

- task blocks do not overlap one another or fixed events;
- a task is assigned only if its full estimated duration fits in a free interval;
- fixed events are read-only and block `[date, date + durationMinutes)`;
- work intervals are generated from the user's local working day and IANA timezone;
- only configured working days are available.

Tasks are ordered by rating per estimated minute, then deadline, then stable task ID. For each task the engine evaluates feasible starts in remaining free intervals, favors a preferred-time match through the scorer's time component, and breaks ties by earliest start. Missing/invalid estimates are returned as unscheduled rather than invented or truncated.

Unscheduled reasons are `insufficient_time`, `deadline_conflict`, `outside_working_hours`, and `preferred_window_conflict`. Deadline conflicts take precedence when a task could fit in available capacity but not before its deadline. The current preferred-window factor is soft: the engine may use an outside-window slot when no better preferred slot is feasible.

## Complexity

With `n` tasks and `e` fixed events, fixed-event merge costs `O(e log e)` and task ranking costs `O(n log n)`. Each placement scans and sorts candidate starts across the remaining free intervals; in the worst case this is `O(n(n + e) log(n + e))`. Memory is `O(n + e)` for the plan and interval candidates. For a typical day, both task and event counts are small; the benchmark stage should measure practical runtime before changing the heuristic.
