# D1 read-replication experiment

This is a staged experiment for issue #47, not a production rollout. The code
is safe to exercise while replication is disabled: D1 Sessions continue to use
the primary database until replication is enabled. Do not enable replication
on `readthebible-db`, deploy to production, or change production data as part
of the preview trial. Issue #47 remains open until the preview baseline,
replication trial, correctness matrix, and keep/revert decision are complete.

## Platform contract

The implementation follows Cloudflare's current D1 documentation:

- [Global read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)
  is enabled per database. It only serves reads from replicas when the Worker
  uses the Sessions API. Writes are always forwarded to primary.
- [`D1Database.withSession`](https://developers.cloudflare.com/d1/worker-api/d1-database/#withsession)
  accepts `first-unconstrained`, `first-primary`, or a bookmark. A Session has
  the same `prepare` and `batch` operations needed by the current hot path.
- A bookmark makes the next Session at least as current as the Session that
  produced it, giving sequential consistency and read-your-writes behavior.
- [`D1Result.meta`](https://developers.cloudflare.com/d1/worker-api/return-object/)
  reports internal SQL duration, rows read/written, the serving region, and
  whether primary served the statement. Local `wrangler dev` does not report
  serving region or primary status.
- Disabling replication can take up to 24 hours to drain replicas. Sessions
  remain supported while replication is disabled, so configuration rollback
  does not have to race a code rollback.

## Request behavior

Every browser request that can touch D1 uses exactly one Session. A read with
no bookmark begins `first-unconstrained`; a mutation and profile-restore lookup
with no bookmark begins `first-primary`. Once a valid bookmark exists, both
continue from that bookmark. Cron delivery remains on the ordinary D1 binding:
it has no browser continuity to propagate and every write already targets
primary.

The bookmark is stored separately from the reader UUID in the
`read_the_bible_d1_bookmark` cookie. It is URL-encoded, `HttpOnly`,
`SameSite=Lax`, `Secure` on HTTPS, scoped to `/`, and refreshed for one hour.
It is never put in a URL, response body, log, Analytics Engine event, or reader
identifier. `/reset` explicitly expires both the reader and bookmark cookies.

The Session wrapper preserves existing `batch()` calls. It adds this
privacy-safe `Server-Timing` data to D1-backed responses:

| Metric | Meaning |
| --- | --- |
| `app` | Total Worker handler time for the D1-backed route |
| `d1` | Union of wall-clock intervals with one or more active D1 calls; description has calls/statements |
| `d1-sql` | Sum of D1's internal SQL durations when metadata is available |
| `worker` | Handler time outside D1 waits (`app - d1`, including concurrent calls only once) |
| `d1-primary` | Primary-served statements over statements with remote metadata |
| `d1-region` | Set of coarse D1 serving regions, such as `APAC` or `WNAM` |

For the normal existing-reader bootstrap, the invariant is two D1 calls and 12
statements: profile/progress in one batch, then ten chapter reads in another.
The expected bounded exceptions are:

| Bootstrap path | D1 calls | Statements | Why |
| --- | ---: | ---: | --- |
| Existing complete reader | 2 | 12 | Two hot-path batches |
| New reader | 2 | 22 | 12-statement creation batch, then ten chapters |
| Existing partial reader | 4 | 26 | Probe, 12-statement repair, reload, chapters |

## Preview experiment procedure

Use database `readthebible-db-preview`
(`240dfe01-86ee-4d26-b99e-8ec803602102`) only. Keep a timestamped worksheet of
every command, build ID, database mode, probe location, and result. Never put a
request `Cookie`, response `Set-Cookie`, cookie-jar content, or other raw header
value in the worksheet. Record only pass/fail assertions and the specific
privacy-safe aggregate fields needed for the comparison, such as parsed
`Server-Timing` durations and statement counts.

1. With a read-only Cloudflare credential, GET
   `/accounts/ea1b650c245740ad1e2122b1941e616f/d1/database/240dfe01-86ee-4d26-b99e-8ec803602102`.
   Record `read_replication.mode`, database size, and table count. It must still
   be `disabled` before the baseline.
2. Review and deploy this commit to the preview Worker only. Do not change the
   database mode yet. Verify `/health`, then run the full preview browser suite.
3. From one probe in each coarse region available to the experiment (at least
   WNAM, ENAM, WEUR, and APAC), use a fresh cookie jar to call `/api/bootstrap`
   once, then repeat it 50 times with that jar. Record response TTFB and all
   `Server-Timing` fields. Discard the first new-reader request from the
   existing-reader latency sample, but retain it as a correctness sample.
4. Exercise the correctness matrix below with unique test UUIDs. All immediate
   bootstraps must use the cookie jar that received the mutation response.
5. Record the matching #38 network-bootstrap RUM p50/p75/p95 for the baseline
   window. RUM is the production-shaped overall result; regional probes supply
   the coarse-geography split without adding IP-derived data to RUM.
6. Record D1 rows read, rows written, query count, and serving-region metrics
   from the D1 dashboard/API for the exact probe window.
7. After explicit review approval, enable `read_replication.mode: auto` on the
   **preview database only**. Read the database back and save the returned
   mode before continuing.
8. Repeat steps 3–6 with the same probe locations, iteration count, reader
   shape, and time-of-day window. Do not reuse the baseline's cookie jars.
9. Record p50/p75/p95 and bootstrap operation costs before/after. Make the
   keep/revert decision using the thresholds below before any production work.

Example response capture uses a temporary directory that is removed on exit.
Inspect cookie attributes locally, but never copy their values or the raw
header file into the worksheet:

```sh
probe_dir="$(mktemp -d "${TMPDIR:-/tmp}/brs-d1-preview.XXXXXX")"
trap 'rm -rf "$probe_dir"' EXIT
curl --silent --show-error --dump-header "$probe_dir/headers.txt" \
  --cookie-jar "$probe_dir/preview.cookies" --cookie "$probe_dir/preview.cookies" \
  --output "$probe_dir/bootstrap.json" \
  --write-out 'ttfb=%{time_starttransfer} total=%{time_total}\n' \
  https://preview.readthebible.nyc/api/bootstrap
rg -i '^server-timing:' "$probe_dir/headers.txt"
# Inspect the redacted cookie and its attributes, then let the EXIT trap clean up.
rg -i '^set-cookie:' "$probe_dir/headers.txt" \
  | sed -E 's/^([^:]+: [^=]+)=[^;]*/\1=<redacted>/'
```

### Correctness matrix

1. New reader: no cookies; verify one reader, ten progress rows, ten rendered
   chapters, two D1 calls/22 statements, and both secure cookies.
2. Existing reader: verify two D1 calls/12 statements for repeated bootstrap.
3. Mutation then bootstrap: independently change translation/font, all ten
   positions, progress day, profile/time zone, schedule/email/Kindle settings,
   onboarding, and push state. Immediately bootstrap or load profile with the
   returned cookie jar and verify the changed value.
4. Partial repair: create a unique preview-only reader with nine progress rows
   and one null anchor. Bootstrap with that reader cookie; verify ten non-null
   rows, ten chapters, and four D1 calls/26 statements. Delete only that unique
   test reader after recording the result.
5. Cookie handling: verify locally that the bookmark is absent from
   URLs/bodies/logs, has
   `HttpOnly; SameSite=Lax; Secure`, survives normal navigation, and is expired
   by `/reset`. A malformed/oversized cookie must fall back safely. Record the
   assertions only; never retain cookie values or raw request/response headers
   in the worksheet.
6. Failure: force a mocked response failure after a write and verify the 500
   still returns the latest bookmark. Never retry a mutation handler.

## Decision thresholds

Replication is a **keep** only if all correctness checks pass, existing-reader
bootstrap remains two calls/12 statements, D1 rows/query costs stay within 5%
for equivalent traffic, and at least two non-primary probe regions improve p75
by either 15% or 20 ms without a p95 regression above 10%. Overall #38 network
bootstrap p75 must not regress by more than 5%. Otherwise the experiment is a
successful no-go and should be reverted.

## Rollback

1. Set preview `read_replication.mode` back to `disabled` and read it back.
   Replica processing may take up to 24 hours to stop.
2. Re-run mutation→bootstrap while Sessions code remains deployed. It must
   still pass, normally with primary serving metadata. This tests the fast,
   configuration-only rollback.
3. If code rollback is also desired, revert the Sessions commit and deploy the
   previous preview build. The separate bookmark cookie becomes inert and
   expires within one hour; `/reset` removes it immediately.
4. Re-run the normal two-batch bootstrap, new-reader, partial-repair, and #38
   RUM smoke tests. Record the final mode and build ID in issue #47.

No production replication change is implied by a preview keep. Production
requires a separate approval, baseline window, time-box, and rollback owner.
