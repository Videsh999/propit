# PropIT repository audit

Baseline: Git commit `dc8234b`, 5 December 2026. The review covered the tracked source tree, README, AGENTS, CLAUDE (which points to AGENTS), production runbook, migrations, CI and published demo. Earlier dated audits document earlier environments.

| Area | Current behavior | Gap to close |
| --- | --- | --- |
| Entry points | Homepage atlas, map search, localities, property and project details, developers, compare, insights, account, sell and about | No dedicated verification journey, staff navigation or governed workspace |
| Geography | MapLibre with vector/raster fallback, viewport and POI queries, shareable filters, radius pins, anchors and constraint relaxation | Roads/isochrones depend on provider. More modes, traffic and official layers need distinct coverage and source labels |
| Catalog | Zod-validated Hyderabad snapshot, indexed in memory, cached briefly. Deterministic sample inventory in demo | No approved catalogue in hosted Supabase at the last verified check. No normalized inventory, licensed transactions or field-level provenance |
| Project detail | Gallery, sections, amenities, available configurations, brochure reader, specifications and sourced community-update model | Tower-level history, licensed plans, occupancy and authenticated milestones require supplied records |
| Accounts | Supabase SSR sessions, email/Google flows, private synced state and durable pending listing/viewing submissions | Hosted SMTP and Google remained unavailable at the last check. No staff grants, moderation or organization boundary in baseline |
| API | Zod request boundaries, CSRF checks on mutations, request caps, service-only budgets, versioned state and idempotent submissions | No operations API, document pipeline or signed payment webhooks |
| Assistant | Context, structured tools, map actions, sources and deterministic fallback. Public demo uses local responses | No document/voice pipeline or formal evaluation set. Source field checks and multilingual coverage need measured evaluation |
| Presentation | Warm theme, shared tokens, interactive map/list view, keyboard palette, reduced-motion rules and accessible form errors | Dark mode is uneven; baseline checks do not establish WCAG conformance or field performance. The Phase 1 staff shell is the first forest-green surface |
| Delivery | GitHub Actions, Next.js build guard, Vercel demo, local PostgreSQL regression tests and HTTP smoke scripts | Phase 1 needs isolated staging, real MFA smoke tests, release approval, performance baselines and restore exercise |

The hosted database was last verified after restoration with five application tables and six policies. The connector still denies project inspection, so newer live schema changes are unverified. The committed SQL is authoritative for local testing. `db/schema.sql` is a future design, not a migration to run.

Priority: establish least-privilege review and auditability on the existing submission data. Keep public map reliability and the sample/real boundary while work proceeds on the dedicated branch.
