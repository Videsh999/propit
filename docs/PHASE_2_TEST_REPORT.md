# Phase 2 test report

Verified on 5 December 2026 on `codex/propit-2-customer`, starting from Phase 1 commit `4841dcb`. Tests ran on an isolated local copy using the locked dependencies, preview mode, and labelled sample data.

| Check | Result |
| --- | --- |
| Lint, strict TypeScript and Next.js production build | Passed |
| Automated test suite | 40 passed. Includes fixed and zero-rate amortization, full payoff, cash purchase, invalid finance inputs, rental vacancy, acquisition totals, savings constraints, buy-versus-rent scenarios, database policies and staff review. |
| Existing HTTP smoke suite | Passed on the final build. Includes radius, polygon, map clusters, anchor fit and zone, natural search, deterministic assistant, comparison and property/project/developer/locality routes. |
| Browser EMI | Verified editable loan terms, price prefill, 390 px layout, zero interest, invalid loan amount and row 240 balance of zero. |
| Browser scenario tools | Verified live recalculation for vacancy, affordability, estimated furnishings and holding period. |
| Hosted baseline | Production alias reports Ready on `dc8234b`. The connected Supabase account still denies schema inspection. The prior signed-in dashboard check confirmed existing customer tables and policies, with custom SMTP disabled and the staff schema absent. |

Hosted auth, real stock, unit availability, published-data trust and end-to-end customer conversion still require isolated staging and authorized source data. This run establishes a local regression baseline and verified calculator behavior. Full customer readiness remains open in the [40-item scorecard](PHASE_2_IMPLEMENTATION_PLAN.md).
