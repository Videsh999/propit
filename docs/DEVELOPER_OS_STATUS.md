# Developer OS continuation status

Updated 2026-12-05 on `codex/propit-foundation-completion`. This report records local implementation evidence only. No hosted migration, deployment, email delivery, Storage upload, or staging acceptance was performed.

## Delivered in this continuation

- **Property measurement basis:** the new migration preserves generic legacy values as `legacy_unknown`, adds distinct carpet, built-up, super built-up, saleable, plot, balcony and terrace fields, records original units, and stores normalized values in square feet. Admin property and unit forms expose distinct fields. Public projections publish only explicitly typed fields and calculate any per-square-foot rate against the declared basis. Rate labels identify that basis; unknown legacy basis shows the rate as unavailable.
- **Organization access:** the migration adds organization roles and a permission map, checks active membership and approved developer status inside database functions, and keeps application and proposal tables private behind security-definer operations with invoker-facing RPCs.
- **Onboarding and review:** signed-in users can save and submit an organization application at `/developer/onboarding`. Staff with review permission and MFA can review applications at `/admin/developer-submissions`; approval creates an approved developer organization and owner membership. Reference strings are not treated as proof of legal status.
- **Proposal center:** authorized members can create revision-bound, checksum-protected private proposals for company profile, project, project revision, unit, inventory, price, availability, property draft, media, document and import metadata. Members can view their organization’s proposals at `/developer/submissions`. Staff can review proposals independently; changing a reviewed payload invalidates that review. Approval does not itself publish public catalogue changes.
- **Dashboard:** `/developer` displays database-derived project, unit, availability, freshness and pending-submission counts for the selected organization. Enquiries and broader analytics are marked unavailable where no source exists.
- **Admin inventory and property area data:** administrative writes and inventory reads carry typed area fields; existing draft/review/publication controls remain the publication gate.
- **Coverage:** `tests/developer-self-service.test.ts` exercises migration application, legacy measurement preservation, cross-organization isolation, onboarding approval, proposal checksum/review, and dashboard scoping.

## 27-module request status

| Module | Status | Evidence or remaining work |
| --- | --- | --- |
| 1. Property measurement schema | Partial, local | Distinct DB/admin/public fields and basis-aware rates. Developer proposal schemas, import mapping, filter semantics and broader data-quality rules still need integration. |
| 2. Organization auth and RBAC | Foundation implemented | DB role permissions, active membership, approved-org checks and isolation tests. No invitation lifecycle; hosted Auth/MFA acceptance remains. |
| 3. Developer onboarding | Local implementation | Save/submit/status and staff approval. Document upload and full correction/resubmission UX are pending. |
| 4. Developer dashboard | Partial | Real project/unit/submission metrics. No activity timeline, enquiries, visits, pending media/document reviews or organization-wide analytics sources. |
| 5. Company profile | Partial | Versioned private proposal type; no company editor, review diff or public-profile publication. |
| 6. Project self-service | Partial | Private project proposal submission; no integrated hierarchy, project editor, preview or revision application workflow. |
| 7. Project workspace | Not implemented | Existing developer projects view remains a read-only portfolio. |
| 8. Interactive inventory | Not implemented | Admin inventory exists; developer matrix and controlled update workflow do not. |
| 9. Price management | Partial | Private price proposal type only; no dedicated workflow/history UI. |
| 10. Availability management | Partial | Private availability proposal type only; no dedicated workflow/history UI. |
| 11. Developer imports | Not implemented | Existing admin CSV importer is unchanged and not organization scoped. XLSX remains unavailable. |
| 12. Developer media | Not implemented | Metadata proposals only; no developer upload or Storage-backed boundary tested. |
| 13. Developer document center | Not implemented | Metadata proposals only; no organization-scoped upload/review access. |
| 14. Unified submission center | Partial | Private proposal create/read, history, revisions and feedback. Existing media/import review pipelines are not unified here; no material-change resubmit workflow. |
| 15. Admin review center | Partial | Application and proposal review with separation of submitter/reviewer and checksum-bound decisions. No assignment, field diff, provenance/document inspection or publish action integration. |
| 16. Team management | Not implemented | Invitation delivery and acceptance lifecycle, role assignment UI, member suspend/revoke and last-owner protection remain. |
| 17. Developer data quality | Not implemented | No developer-specific quality issue view or remediation flow. |
| 18. Quality automation | Not implemented | Existing quality scans remain manual; no scheduler or reliable queue is configured. |
| 19. Enquiries and CRM | Not implemented | No organization-scoped enquiry inbox or response flow. |
| 20. Analytics | Partial | Basic database-backed dashboard counters only. |
| 21. Notifications | Not implemented | No durable in-app or email notification events for review changes. |
| 22. Premium UX | Partial | Responsive onboarding, proposal and staff review views. The module set is not complete. |
| 23. Security | Partial, locally tested | DB authorization and tenant-isolation coverage added. No hosted Auth, MFA, Storage, rate-limit or browser security acceptance. |
| 24. Automated tests | Local tests pass | 54 total test cases pass in the dependency mirror, including the added developer self-service regression test. |
| 25. Synthetic E2E | Partial | Existing database-backed synthetic tests; no browser journey for this continuation. |
| 26. Hosted/staging acceptance | Blocked | Hosted Supabase/Storage and staging access are unavailable in this environment; migration is not applied remotely. |
| 27. Completion and handoff | Partial | Status and exact next task recorded here; the full acceptance matrix remains open. |

## Verification

- `npm test`: 54 passed, 0 failed, using the isolated dependency mirror at `/private/tmp/propit-ui-check.pragbD`.
- `npm run typecheck`: passed in that mirror.
- `npm run lint -- --no-cache`: passed in that mirror.
- `npm run build -- --webpack`: passed in that mirror with Next.js 16.4.6.
- `git diff --check`: passed in the workspace.
- PostgreSQL behavior was exercised with PGlite and synthetic identities. This does not establish hosted Supabase Auth, RLS, Storage or browser acceptance.

## Exact next task

Implement the organization team invitation and membership lifecycle first: secure hashed single-use expiring invitations, exact-email acceptance, constrained role assignment, revocation, suspension, membership history and protection for the last owner. Then build the organization team UI and verify cross-organization denial in PGlite. Follow with dedicated project/inventory/pricing/availability workspaces that turn approved proposals into controlled operations. Keep hosted acceptance blocked until authorized staging credentials and Storage are available.
