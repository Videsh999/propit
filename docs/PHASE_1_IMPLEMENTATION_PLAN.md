# PropIT 2.0 Phase 1 implementation plan

Work on `codex/propit-2-foundation`. Each milestone has a working entry point, permission and persistence checks where applicable, a browser acceptance run and a reproducible build. The earlier listing review lane is part of the baseline and is carried forward. The [master requirements tracker](propit-2/REQUIREMENTS_TRACKER.md) covers the full product; this plan is the Phase 1 release sequence.

| Milestone | Scope | Acceptance evidence |
| --- | --- | --- |
| 1. Audit and baseline | Repository, Rezy, technical debt, security, performance, architecture and branch. | Six audit/plan documents, reproducible baseline checks, live alias and coverage limits. [Repository audit](REPOSITORY_AUDIT.md) |
| 2. Design and navigation | Forest and ivory visual identity, semantic tokens, typography, dark mode, accessible components and component preview. Responsive public, discovery, profile, auth, developer and staff layouts. Homepage with map, lifestyle research, developers, localities, trust and next actions. Information-rich property cards. | Keyboard and focus flows, meaningful empty/error states, touch and reduced motion, responsive checks and documented color contrast. [Design system](DESIGN_SYSTEM.md) |
| 3. Data and access | Roles, grants, users and organizations, owned customer and workforce data, selective normalization, numeric pricing and geographic indexes. Auth, verification, recovery, signed storage and audit. | Reconcile live schema in staging, prove migration safety and two-organization isolation, run real AAL1/AAL2 tests and verify local UI/API flows. Keep sample, proposed, observed and verified records labeled consistently. |
| 4. Command Center | Sidebar, overview, source-derived metrics and trends, action center, permission-aware search, people and roles, filters, tables, audit and system health. | Each table and action uses an actual backend. Check role-restricted results, safe empty states, defined metrics, refresh, pagination and exports. |
| 5. Properties and projects | Eight-step property intake, detail views, valid revision/publication/archive flows, project→phase→tower→floor→unit hierarchy, availability matrix, sourcing, price history and duplicate review. | Demonstrate the complete editing and publication sequence, archived stock, concurrent updates, dated availability evidence and preservation of earlier values. |
| 6. Developers | Legal and public profiles, organization onboarding and approval, authorized team invitations, portfolio and private evidence, protected developer portal and versioned submissions. | Demonstrate application to approval, scoped invitations, independent review, concurrent updates and an attempted cross-organization read denied by the database. |
| 7. Data operations | Source registry and health, provenance, import mapping/preview/validation/deduplication/retry/reporting, media library, private document review and quality metrics. | Exercise real CSV/Excel and authorized JSON pipelines. Replay identical imports safely. Confirm quarantine, signed access and review table results. |
| 8. Staging acceptance | Responsive and accessibility checks, code quality, observability, regression tests, production build, provider smoke tests and release documentation. | Review auth, permissions, organization scopes, property/project workflows, price and availability, developer onboarding, media, imports, map and assistant. Record deployed SHA, database version and recovery checks. |

## Dependencies and release

- Obtain schema visibility and a separate Supabase staging project for hosted tests. The connection currently denies schema inspection on `axxpkrjzgkyychswjwqr`.
- Use authorized catalogue, availability, image and document sources. Record a source, collection date, freshness and reviewer for material fields.
- Configure mail delivery and Google or phone authentication where those flows are enabled. Treat unavailable providers as an unavailable state and publish verification evidence in staging.
- Keep destructive database actions and production promotion gated on explicit approval. Complete Phase 1 acceptance before Phase 2 development.
