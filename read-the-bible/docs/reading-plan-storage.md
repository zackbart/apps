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

The old `progress` table remains intact and usable. The plan-aware Worker moves
its authoritative request path to the new tables and repairs known missing
active state defensively. Removing `progress`, its legacy reader columns, or the
compatibility triggers is deliberately deferred until a separate migration
after the plan-aware Worker has shipped and the rollback window has closed.

## Plan-aware Worker cutover

Migration `0015_plan_revision.sql` adds the monotonic `readers.plan_revision`
used by the plan-aware Worker. D1 batches are atomic, but switching plans needs
a coherent read before the Worker can materialize virtual positions. Every
plan-state mutation therefore guards its auxiliary statements with the active
plan pointer, revision, status, and reader time zone, then changes the pointer
and/or increments the revision with a final compare-and-swap statement. A
stale request changes no rows and receives a conflict response.

Each new-Worker batch also holds a request-specific `plan_write_token`. That
token prevents a losing batch from borrowing another writer's guard and lets
the companion legacy triggers distinguish an intentional mirror write from an
old-Worker write. Tokenless legacy Horner inserts, updates, and deletes advance
`plan_revision`; new-Worker Horner batches advance it once in their final CAS.
`plan_switch_epoch` lets the new Worker reject its own tokenless compatibility
endpoints after the first switch, closing the A → B → A ambiguity for requests
it can identify.

The active plan and `reader_plan_progress` are authoritative for reading,
bootstrap, profile, starting-position, and progress-adjustment APIs. Horner
writes are mirrored to the legacy `progress` table in the same atomic batch so
a rollback remains safe. The database cannot distinguish a stale old browser
request from traffic served by a deliberately rolled-back Worker, so the
one-way bridge remains authoritative whenever Horner is active—even after a
switch epoch. This accepts bounded cross-version overlap in favor of preserving
every rollback write; the active pointer still prevents legacy traffic from
advancing paused Horner state. A tokenless legacy write canonicalizes the
Horner plan clock to `day_position = 0` plus the latest legacy origin anchor,
so metadata and track selections stay on one clock even after thawing. A
token-held new-Worker mirror skips that plan-row side effect because its batch
writes the coherent split clock itself.

If an active Horner pointer survives without its `reader_plans` row, repair
reconstructs the origin-based plan anchor from the latest mapped legacy track
anchor. Missing or null legacy tracks count as today, matching Horner's
independent-track behavior without inventing elapsed history.

Switching materializes paused track positions and the plan day. Thawing derives
each track's original position/anchor from that frozen plan day, preserving both
the selected chapter and its rewind boundary while dormant days add no drift.
Finite plans keep one shared day clock: keyed starting positions seek every
track to the same plan day and preserve rewind to Day 1, adjustments are bounded
through the final reading day, and completion remains an explicit transition.
Changing the reader time zone
rebases active, paused, and rollback-table anchors by the signed difference
between the old and new local dates in one guarded batch; this preserves the
reading day while keeping stored anchors at or before the new local today.
Delivery, push, Kindle, offline reading, audio, and visible plan selection
remain on their prior contracts until their dedicated rollouts.

## Retired preview plans

Migration `0020_remove_retired_reading_plans.sql` removes the preview-only
standalone `gospels` and `psalms` plans. Paused and finished rows are deleted.
An active reader returns to the plan picker (`active_plan_id = NULL`). Any
dormant Horner parent, its cascaded plan progress, and legacy Horner progress
are removed for that reader, so both public plans can subsequently start
through the normal clean Day 1 path.
This deliberately avoids guessing whether hypothetical preview-only state is
safe across reader-local timezone boundaries; preview had no persisted retired
plan rows when the migration shipped. The transition increments the plan
revision and switch epoch, clears any write token, and deletes retired-plan
delivery and mutation receipts. The identically named `gospels` and `psalms`
tracks inside Horner remain part of the catalog and are unaffected for every
reader outside this retired-active reset.
