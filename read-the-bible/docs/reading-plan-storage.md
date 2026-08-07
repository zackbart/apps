# Reading-plan storage rollout

Migration `0014_reading_plan_state.sql` is intentionally expand-only. It adds
three pieces of plan-aware state without changing the contract used by the
currently deployed Horner Worker:

- `readers.active_plan_id` names the scheduled plan and defaults to `horner`;
  it may be `NULL` after a finite plan is finished.
- `reader_plans` stores one row per reader and immutable plan ID, including its
  active, paused, or finished status, start/completion dates, and a plan-level
  virtual day/anchor that can be materialized when the plan is paused.
- `reader_plan_progress` stores virtual progress by reader, plan ID, and stable
  track ID. Position and anchor date remain the rotation inputs; positions are
  not written forward each day.

All legacy `progress` rows are copied to the Horner plan with explicit numeric
list-to-track mappings. Their position, anchor, completion counter, and update
timestamp are preserved exactly. Small one-way triggers mirror Horner inserts,
updates, and deletes made by an old Worker during the migration/deploy gap, so
readers created in that window arrive at the plan-aware Worker with complete
state.

The old `progress` table remains intact and usable. Issue #74 will move the
Worker's authoritative request path to the new tables and repair any missing
state defensively. Removing `progress`, its legacy reader columns, or the
compatibility triggers is deliberately deferred until a separate migration
after the plan-aware Worker has shipped and the rollback window has closed.
