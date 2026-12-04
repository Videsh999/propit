# Phase 1 performance audit

## Baseline measurements

One serial HTTP sample per route from the workstation on 5 December 2026. HTML sizes are response bytes for these requests. Time to first byte includes connection and server time in this run. These observations do not establish population percentiles or mobile rendering speed.

| Public demo route (`dc8234b`) | HTTP status | Bytes | First byte | Total |
| --- | ---: | ---: | ---: | ---: |
| `/` | 200 | 342,258 | 513 ms | 1,069 ms |
| `/search` | 200 | 226,124 | 377 ms | 402 ms |
| `/projects` | 200 | 256,054 | 380 ms | 400 ms |
| `/developers` | 200 | 59,419 | 319 ms | 327 ms |
| `/api/health` | 200 | 58 | 4,467 ms | 4,467 ms |

The development build on `0f62a26` completed with Next.js 16.4.6 and Node.js 22. A 100-request local property search run at concurrency 10 against deterministic sample data returned 0 errors, p50 16 ms, p95 30 ms and a 40 ms maximum. Map layer and glyph checks passed. Live inventory, PostgreSQL workload and browser rendering are separate benchmarks.

## Priorities

| Priority | Finding | Verification |
| --- | --- | --- |
| High | Homepage and search send locality and map data with the first response. The approved dataset can have larger geometry, photo and inventory volumes than the demo. | Measure RSC/HTML and hydration at minimum and maximum supported snapshot sizes. Track initial map readiness and legibility at representative screen sizes. |
| High | Hosted health includes service checks. The sampled response took over four seconds. | Capture repeated staging measurements and separate service readiness from inexpensive reachability if operator workflows need both. |
| High | No field baseline for p75 LCP, INP or CLS or a tested slow-device budget is available. | Capture repeatable mobile and desktop lab traces for homepage, search, property/project and admin, then compare with real field metrics where available. |
| Medium | The root dynamically renders for CSP and uses shared chrome and MapLibre styles. | Compare affected routes and measure JS execution and transfer. Preserve per-response nonce correctness while isolating heavy route assets. |
| Medium | Large CSV/Excel intake could contend with interactive traffic after those features exist. | Load test background import jobs, idempotent retry and search at the same time in staging. |

Use snapshots with representative coverage and avoid testing live dataset mutations. Track media dimensions, viewport cap and accessible alternatives as part of release acceptance.
