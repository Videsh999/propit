# PropIT Phase 2 implementation plan

Branch `codex/propit-2-customer` starts at Phase 1 development commit `4841dcb`. The 40-item scorecard credits complete, verified Phase 2 tasks. Existing behavior gives a starting point for each item.

## Phase 1 dependency check

| Dependency | Verified baseline | Remaining gate |
| --- | --- | --- |
| Authentication and authorization | Email-link and Google paths exist. Local SQL and API tests exercise owner isolation, role revocation and AAL2 staff checks. | Hosted SMTP, configured provider flows and real AAL2 in isolated staging. The last signed-in dashboard check showed custom SMTP disabled and the development staff schema absent from production. |
| Property and developer management | Owner intake, staff review and public catalogue-backed developer profiles exist. Staff review records an atomic audit event. | Full admin editing and lifecycle, organizations, developer review and dated unit-level inventory are pending. |
| Publication | Only the service operator can publish a validated catalogue snapshot. Local SQL verifies public access to published snapshots and denies unauthorized publication. | An authorized Hyderabad catalogue and staging publication test with versioned provenance are required for real-stock acceptance. Approving an intake submission and publishing inventory are separate operations. |
| Customer conversions | Viewing intake and owner-read policies are present. | No production acceptance for assignment, developer isolation, status changes, or consented notifications. |
| Search, map and design | Existing query parsing, pinned radius, multi-locality search, spatial lookups, preference-based scoring, Livable Zones, assistant fallback and shared theme are the baseline. | Real-data accuracy, route quality and full responsive and accessibility acceptance remain to be verified. |

See [Phase 1 acceptance plan](PHASE_1_IMPLEMENTATION_PLAN.md) and [repository audit](REPOSITORY_AUDIT.md).

## 40-item completion scorecard

| Area | Verified | Task and current status |
| --- | ---: | --- |
| Premium interface | 0/4 | **Homepage redesign** partial, map and developer discovery present. **Desktop navigation** partial, shared existing header. **Mobile navigation** partial, existing keyboard disclosure. **Customer layouts** partial, public and account shells exist. |
| Intelligent discovery | 0/4 | **Search engine** partial, current catalogue queries. **Advanced filters** partial, budget, area, floor, configuration and multi-locality. **Natural-language search** partial, local parser and geocoding. **Smart no-results** partial, explicit relaxation in discovery. |
| Spatial intelligence | 0/5 | **Map workspace** partial, MapLibre split view and radius/draw controls. **Map layers** partial, existing points of interest and provider fallbacks. **LifeMap anchors** partial, location and distance preferences. **Livable Zones** partial, existing geometry and explanation. **Compatibility scores** partial, existing anchor-based scoring. |
| Property intelligence | 0/5 | **Property details** partial, existing SSR facts and media. **Project pages** partial, galleries, configurations, plans, amenities and community notes. **Unit inventory** blocked on dated and authorized availability records. **Locality pages** partial, existing indexed catalogue and metrics. **Developer profiles** partial, catalogue portfolio with onboarding pending. |
| Decision tools | 4/6 | **Comparison Studio** partial, current compare view. **EMI calculator** verified with manual inputs, sliders and repayment schedule. **Ownership cost** has an itemized calculator and needs jurisdiction-specific rules. **Affordability**, **buy-versus-rent** and **rental yield** have verified calculators. |
| Customer workspace | 0/6 | **Customer dashboard** partial, account profile. **Onboarding** pending preferences flow. **Saved properties** partial, existing sync and local demo. **Shortlists** partial, one saved list. **Saved searches** partial, existing saved views. **Recommendations** pending explainable ranked results. |
| Customer conversion | 0/4 | **Enquiries** partial, existing lead intake. **Site visits** partial, existing durable request intake. **Notifications** pending preference, delivery and unsubscribe flows. **Admin synchronization** blocked on scoped status and assignment workflows. |
| Production readiness | 0/6 | **Mobile optimization** partial, selected browser checks. **SEO** partial, existing metadata and sitemap. **Performance** partial, local baselines. **Accessibility** partial, contrast and selected keyboard checks. **Security testing** partial, local policy and HTTP tests. **Documentation** partial, acceptance and calculation notes. |

**Total verified 4/40 (10%).** Release requires real catalogue, authenticated staging and customer workflows. The submitted brief also requires analytics, localization, provenance and private scenario storage. These remain tracked as acceptance work in the corresponding milestones and are outside the completed EMI task.

## Engineering references

[Customer experience](CUSTOMER_EXPERIENCE_ARCHITECTURE.md) · [Search](SEARCH_ENGINE_ARCHITECTURE.md) · [Geospatial](GEOSPATIAL_ARCHITECTURE.md) · [LifeMap](LIFEMAP_ALGORITHM.md) · [Scoring](COMPATIBILITY_SCORING.md) · [Finance](FINANCIAL_CALCULATIONS.md) · [Workspace](CUSTOMER_WORKSPACE.md) · [Recommendations](RECOMMENDATION_ENGINE.md) · [Test report](PHASE_2_TEST_REPORT.md)
