# PropIT Phase 3 implementation plan

Phase 3 starts from `07ef4d0` on `codex/propit-3-intelligence`. The count below credits only completed checklist items. A working first slice of a larger feature counts as partial.

## Repository and data readiness

| Dependency | Observed baseline | Release requirement |
| --- | --- | --- |
| Phase 1 staff and publication | Source includes narrow staff RPCs with MFA, owner RLS, listing decisions and append-only review records. An independent trusted publisher activates a validated inventory snapshot. Local SQL tests cover those boundaries. | Hosted grants and staff actions need a staged acceptance run. Organization isolation, private upload storage and professional review are pending. |
| Phase 2 customer features | Discovery, anchor distances, Livable Zones, catalogue pages, comparison, profile state and finance tools exist. The last Phase 2 scorecard credited four of forty items. The deployed site operates in demo mode. | Approved live stock, complete request workflows and real provider tests are pending. |
| Assistant and tools | One Anthropic integration runs bounded tool calls in the chat route. Local answers reuse public catalogue lookups and official guidance. The route validates inputs and emits text, tool actions and source links. Demo uses local responses. | Preserve these boundaries. Provider abstraction, versioned prompts, source-level evidence and retrieval evaluation are pending. |
| Transaction records | The catalogue schema has listing asking prices and modelled locality figures. The repo audit found no authorized closed-sale feed. | Obtain permitted comparable transactions with dates, matched entities and coverage. Evaluate on held-out transactions before publishing valuation ranges. |
| Legal and ownership evidence | Public registry guidance links exist. The repo audit found no authorized ownership document corpus or private intake pipeline. | Establish rights, retention, storage permissions, document integrity, page-level extraction and reviewer authority. |
| Infrastructure and market evidence | Existing basemap and points of interest support discovery. Authorized development milestones and recorded transaction series were unavailable to this audit. | Obtain dated and permitted source records, reconcile conflicting milestones and document freshness expectations. |
| Hosted Supabase | The connected account returned a permission error for the PropIT project. Previous read-only dashboard checks found the customer baseline tables and no staff schema in the schema picker. | Verify current schema, auth and isolated staging before any hosted migration or confidential document workflow. |

## 43-task tracker

| Workstream | Complete | Scope and status |
| --- | ---: | --- |
| Intelligence foundation | 2/5 | **Repository audit** and **data readiness assessment** complete. **Evidence registry**, **background processing** and **security architecture** remain partial or planned. |
| PropIT AI | 0/6 | **Provider abstraction** pending. **AI tool registry**, **context awareness** and **source citations** have a baseline. **RAG pipeline** and **AI evaluation** pending. |
| Property valuation | 0/5 | **Comparable analysis**, **price history**, **valuation calculations**, **confidence methodology** and **model evaluation** need authorized data and accuracy evidence. |
| Property Passport and Verify | 0/6 | **Digital property identity**, **ownership claims**, **secure document uploads**, **extraction**, **discrepancy detection** and **professional review** pending approved identity and document workflow. |
| Market and development intelligence | 0/4 | **Horizon**, **Pulse**, **developer intelligence** and **data freshness monitoring** require dated, licensed evidence and ingestion. |
| Advanced decision tools | 0/5 | **Decision Lab** partial. Rate and expense sensitivity is working, with multi-property and lifestyle comparison still pending. **Floor plan analysis**, **Negotiator**, **risk intelligence** and **intelligence reports** pending. |
| AI command center | 0/6 | **Provider management**, **prompt management**, **knowledge base**, **model registry**, **cost monitoring** and **emergency controls** pending. |
| Production readiness | 0/6 | **Security testing**, **AI evaluation**, **performance optimization**, **accessibility**, **documentation** and **staging validation** remain open for whole-phase acceptance. |

**Verified completion 2/43 (about 5%).** Local checks cover the existing database rules and the deterministic Decision Lab slice. Staging and datasets are gates for real intelligence. [Decision Lab method](DECISION_LAB.md) · [Test report](PHASE_3_TEST_REPORT.md)

## Evidence boundaries

Preserve transaction observations, asking prices, user scenarios and regulatory guidance as separate categories. Real intelligence requires a source identifier, authorized usage, relevant observation date, publication state and a traceable evidence record. Keep document pages, owner identities and user-provided financial assumptions private. A provider outage or missing source leaves the corresponding result unavailable.
