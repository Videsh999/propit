# Phase 1 technical debt

| Priority | Finding | Next acceptance check |
| --- | --- | --- |
| Critical | The hosted dashboard confirms existing table policy names. The public deployment is a labelled demo and provider configuration and approved catalogue data are still unverified together. | Reconcile migrations, grants and policies in separate staging and run a live-data, email, OAuth and MFA smoke test with controlled accounts. |
| High | Sale intake and review are durable, but published stock comes from an independent snapshot. There is no full listing lifecycle spanning staff edits, approval, publication and archive. | Test each transition and failure or retry with a database transaction, permissions and a corresponding audit event. |
| High | No organization-scoped team and inventory model exists in the applied migrations. Document and media uploads lack application-managed storage policy coverage. | Prove access isolation with two organizations and verified DB/storage journeys before enabling partner access. |
| High | Search, map assembly, nearby places and market analytics share a large `src/lib/data/repository.ts`. Snapshot and local seed inputs have different capacity and reliability. | Profile first. Extract boundaries around independently tested search and normalized queries when they gain a second use or distinct scaling requirement. |
| Medium | `src/components/home/property-rail.tsx` has no discovered import. `src/components/home/sections.tsx` is used by Insights, while several earlier homepage composites no longer have route callers. | Verify the route import graph and advertised customer flows before removing the inactive exports. |
| Medium | Project cards, admin and public controls duplicate some styling and state patterns. The dark CSS selector exists globally without a working public theme setting. | Define common tokens and controls, exercise them on existing routes, and run responsive and keyboard comparisons. |
| Medium | The root loads shared navigation, assistant and MapLibre CSS on nearly all pages. A full map is appropriate for discovery. Its transfer cost elsewhere needs measurement. | Compare cold and warm bundles and route-specific client work, then defer only measured overhead. |
| Medium | `db/schema.sql` and committed migrations can be mistaken for the same schema. | Keep committed migrations executable in order. Mark speculative schema clearly and tie tables and permissions to their milestone. |
| Low | Sample-locality selections and map display thresholds are embedded in feature code. | Keep stable product choices close to the feature. Move changeable data and provider cutoffs into tested settings when needed. |

No TypeScript error or broken route was found in the tested baseline. The smoke suite covers representative paths. Broader usage, interactive control and dependency reachability checks should precede removals.
