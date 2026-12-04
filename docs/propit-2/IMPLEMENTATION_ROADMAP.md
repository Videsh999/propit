# Implementation roadmap and tracker

The [requirements tracker](REQUIREMENTS_TRACKER.md) maps the complete master brief and all Command Center modules to their current status.

| Phase | Reviewable deliveries | Status |
| --- | --- | --- |
| 0. Audit | Repository, public benchmark, requirements, architecture, design and release sequence | Documented in this directory |
| 1. Foundation | MFA and scoped staff roles, seller intake, audit history, published source report. Follow with isolated staging, organization membership and project/developer review | First staff slice implemented on the development branch. Staging acceptance pending |
| 2. Customer experience | Navigation, natural search, financial planning, project/locality/detail improvements and comparisons | Existing search and comparison are the baseline |
| 3. Operations | Evidence workflows, secure uploads, CRM, governed import, support, CMS | Pending data and operational ownership |
| 4. Intelligence | Price comparables, real-route LifeMap, Future Radar, provenance-based Passport, Decision Lab | Depends on source rights and evidence quality |
| 5. Marketplace | Buyer requirements, offers, visits, transaction coordination, billing | Depends on consent controls and approved providers |
| 6. Expansion | Real-asset 3D, collaboration, community, management and more cities | After readiness and measured demand |

Keep each release on a development branch. Test the smallest complete flow before extending coverage. Finish provider setup and authorized data imports in staging, review real auth and permissions there, and obtain explicit production approval for major changes. Preserve the labelled public demo until approved to release a replacement. Do not apply schema changes to the live project from this branch.

Immediate release blockers: staging credentials and restored migrations need independent verification, mail/OAuth setup needs provider configuration, and real listing/transaction sources need authorized data. Backfill provenance and performance measurements before claiming market coverage or production readiness.
