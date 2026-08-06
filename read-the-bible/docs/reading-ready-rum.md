# Reading-ready RUM

The home page sends one best-effort event after Scripture is visible. The event
goes to the `readthebible_rum` Analytics Engine dataset in both environments;
`blob7` separates `preview` from `production`. A failed, rejected, or offline
request is deliberately silent and cannot delay the reading.

## Definitions and schema

`navigation-to-reading` starts at the document's Performance time origin and
ends when the first complete reading payload is rendered. `source` is `device`
when that payload came from the date- and reader-scoped Cache Storage snapshot,
and `network` when it came from `/api/bootstrap`.

A **cold** load is the first reading rendered in a browser tab. Once that tab
has rendered a reading, subsequent reloads or navigations in the same tab are
**warm**. This is a fixed `sessionStorage` marker, not an identifier; browsers
that deny storage are conservatively classified cold. `sw_state` reports
whether a service worker controlled the document at measurement time.

| Analytics Engine column | Meaning |
| --- | --- |
| `index1` | `environment:source:sw_state`, the non-identifying sampling cohort |
| `blob1` | `device` or `network` source |
| `blob2` | `cold` or `warm` tab load |
| `blob3` | `controlled` or `uncontrolled` service-worker state |
| `blob4` | content-hashed browser bundle filename (app build) |
| `blob5` | effective connection type, or `unavailable` |
| `blob6` | Save-Data `on`, `off`, or `unavailable` |
| `blob7` | `preview` or `production`, set by the Worker |
| `double1` | navigation-to-reading milliseconds |

There is no event, session, reader, or cohort identifier. The endpoint ignores
unknown JSON fields and writes only the validated columns above. It never reads
the reader cookie and does not log request bodies or failures. It collects no
email, URL, chapter, translation, user-agent, or IP-derived field.

## Sampling and retention

Initially every eligible page load is submitted: one small event is the
smallest useful low-traffic baseline. Analytics Engine can adaptively sample by
`index1`; all counts and percentiles below therefore use `_sample_interval` as
their weight. Cloudflare retains Analytics Engine data for three months. Review
volume and usefulness after the first production week before adding fields or
application-side sampling.

## Percentile query

The Cloudflare SQL API accepts the query below. It returns the required
p50/p75/p95 split by source, environment, and service-worker state, with
sampling-corrected event counts.

```sql
SELECT
  blob1 AS source,
  blob7 AS environment,
  blob3 AS sw_state,
  SUM(_sample_interval) AS page_loads,
  quantileExactWeighted(0.50)(double1, _sample_interval) AS p50_ms,
  quantileExactWeighted(0.75)(double1, _sample_interval) AS p75_ms,
  quantileExactWeighted(0.95)(double1, _sample_interval) AS p95_ms
FROM readthebible_rum
WHERE timestamp >= NOW() - INTERVAL '7' DAY
GROUP BY source, environment, sw_state
ORDER BY environment, source, sw_state
```

Run it with an Analytics Read token (never commit the token):

```sh
curl "https://api.cloudflare.com/client/v4/accounts/ea1b650c245740ad1e2122b1941e616f/analytics_engine/sql" \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --data-binary @- <<'SQL'
-- paste the query above
SQL
```

## Privacy and release verification

Before merge, the implementation search below must produce no matches:

```sh
rg -n 'read_the_bible_reader|READER_COOKIE|readCookie|readerId|email' \
  src/client/rum.ts src/rum.ts
```

After preview has traffic, capture a bounded sample (the only selectable
payload columns are listed explicitly):

```sql
SELECT timestamp, blob1, blob2, blob3, blob4, blob5, blob6, blob7, double1
FROM readthebible_rum
WHERE blob7 = 'preview'
ORDER BY timestamp DESC
LIMIT 20
```

Confirm the sample contains only the documented enums/build filename/duration.
Also run this guard query; it must return zero rows:

```sql
SELECT blob1, blob2, blob3, blob4, blob5, blob6, blob7
FROM readthebible_rum
WHERE match(concat(blob1, blob2, blob3, blob4, blob5, blob6, blob7),
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|@')
LIMIT 1
```

Exercise four page paths in preview: an initial network bootstrap without a
controller, a controlled reload from the device snapshot, an offline controlled
reload, and a load where the telemetry request is blocked in browser developer
tools. Scripture must render in all four cases. The first two online loads each
produce exactly one event; the offline and blocked attempts produce none.
