# Developer OS continuation status

Updated 2026-12-05 on `codex/propit-foundation-completion`. This report records local implementation evidence only. No hosted migration, deployment, email delivery, Storage upload, or staging acceptance was performed.

## Approved proposal execution

The [proposal execution migration](../supabase/migrations/20261205200000_developer_proposal_execution.sql) and [staff review workspace](../src/app/admin/developer-submissions/page.tsx) connect private proposals to authoritative writes. Staff compare the proposed values, the target captured at submission, and the current target. Application requires the approved revision and checksum, active staff write permission and MFA. The submitter cannot apply their own proposal. Application locks the target records and writes a unique outcome for the approved revision. Repeat calls return the recorded result. Conflicts and failed attempts are recorded with separate status feedback, and failed batch transactions roll back their writes. A conflicted proposal can go back for corrections and renewed review. Older approvals without a captured target need a new submission.

| Workflow | Local outcome and limits |
| --- | --- |
| Authoritative application | New projects and revisions enter the existing staff catalogue workflow as drafts. New units, unit metadata, property area corrections, and dated price and availability observations use existing writers and constraints. Property area corrections also enter staff review as drafts. Organization profile proposals remain review-only. |
| Public catalogue | A separate MFA-protected staff publication action updates eligible linked, already-published sale listings through the versioned snapshot publisher. It preserves other records and approved images. The discovery payload and listing UI show the updated asking price and dated stock status. Price and availability dates stay separate, and availability becomes unconfirmed after 30 days. Standalone project publication and project-level public stock totals remain open. |
| Bulk inventory | Select units or all results matching the filters up to 200 units. The preview calculates fixed price, per-square-foot price, percentage, or fixed adjustments in PostgreSQL. It also previews availability, configuration and area corrections. The checksum covers the canonical preview and original target values. Any invalid row blocks submission. Each approved batch applies atomically. |
| Developer CSV | The [developer import screen](../src/app/developer/imports/page.tsx) reuses Data Import Center parsing, mapping, normalization and validation for price and availability observations. It records file SHA-256, name and row source in the same private bulk proposal workflow. New files can correct failing rows. Developer CSV for new units and projects, import job retry and XLSX remain open. |
| Ownership transfer | The [ownership migration](../supabase/migrations/20261205210000_organization_ownership_transfer.sql) and [security workspace](../src/app/developer/settings/security/page.tsx) support a 24-hour transfer to an active unrestricted administrator with a verified email. Both parties verify TOTP within 10 minutes of initiation or acceptance. The explicit acceptance atomically promotes the recipient and changes the previous owner to administrator. Pending transfers can be cancelled. Invalid administrator invitations from the former owner are revoked. |
| Quality and notifications | Application runs existing quality rules for affected records and records the scan. Proposal and ownership outcomes appear in the scoped notification inbox. Periodic quality scans and external messages still require their respective infrastructure. |
| Developer media and documents | Requests are bound to an existing ready asset belonging to the organization and linked to the authorized project or developer. The proposal records the asset version. Staff use Media Studio for files and reviews. Developer uploads and verified Storage workflows remain open. |

The [proposal and ownership integration tests](../tests/developer-proposal-execution.test.ts) use synthetic accounts to exercise permission and MFA checks, private approval, application, price and availability history, idempotency, a changed target, batch rollback and retry, CSV provenance, catalogue publication and ownership acceptance. The main checkout passed all 57 automated tests, TypeScript, lint, the Next.js production build and the Git whitespace check. PGlite uses a local connection. True concurrent transactions, hosted Supabase Auth, Storage, email delivery, and authenticated browser journeys remain unverified.

The smallest remaining operational task is to connect a staff-approved project revision to the versioned public project snapshot, then verify one authenticated developer-to-customer journey on authorized staging. Developer CSV unit and project intake, full import job recovery, developer uploads and hosted acceptance remain open.

## Organization and team milestone at 6b189ca

The [team migration](../supabase/migrations/20261205190000_organization_team.sql) and [team workspace](../src/app/developer/team/page.tsx) extend the organization membership model. A team manager can create, replace or revoke an invitation. The recipient can inspect, accept or decline it after signing in with the verified matching email. The link keeps its secret in the URL fragment and the browser removes it from the address bar. The database stores a SHA-256 digest of two random UUIDs. Creation is capped at 20 invitations per inviter per hour. Authenticated acceptance requests share a fixed ten-minute budget of 30 requests. Links expire after 72 hours by default, with a supported range of 1 to 168 hours. Replacement revokes the old link atomically. Launch environments require a configured email provider for delivery. The current workspace offers manual copying.

The database locks the organization and invitation before consuming a link. It binds acceptance to the stored organization, role and project assignments and checks the inviter’s current authority. Existing membership records require explicit management. A consumed invitation returns an already-accepted state on replay. Suspension and revocation are checked with the caller’s current membership. Owners are protected from ordinary team mutations. Ownership transfer, step-up authentication, and management of organizations with no active owner remain open.

| Role | Organization permissions and project capabilities |
| --- | --- |
| Owner | All currently defined organization permissions. May manage non-owner roles, including administrators. |
| Administrator | Same operational permissions as owner. May manage roles below administrator. |
| Project manager | Read projects and inventory, propose projects and inventory, submit observations, media and documents, read enquiries and analytics. |
| Inventory manager | Read projects and inventory, propose inventory and observations, read analytics. |
| Sales manager | Read projects, inventory and analytics, and read and respond to enquiries when available. |
| Sales representative | Read projects and inventory, and read and respond to enquiries when available. |
| Marketing manager | Read projects and analytics, and submit media and document proposals. |
| Document manager | Read projects and submit document proposals. |
| Read-only analyst | Read projects, inventory and analytics. |
| Representative | Read organization and project information. Legacy membership role. |

All roles can read organization context. Only unrestricted owners and administrators can manage teams. Project restrictions narrow the role permissions. A null assignment covers the organization’s projects and an empty assignment grants access to none. A project ID always has to belong to the selected organization. Restricted members cannot create organization-wide proposals. The switcher, project and inventory reads, dashboard and proposal paths evaluate scope at the database on each request. No role grants platform staff access. Finance-specific team roles are deferred until a corresponding operational permission exists.

| Workflow | Local status |
| --- | --- |
| Team directory | Search, role/status/project filters, pagination, sorting, member role/assignment changes, suspend/restore/revoke, manual invites, and owner audit history. |
| Project portfolio and details | Scoped portfolio and detail routes show recorded fields, phases, towers, floors, inventory counts, pending project proposals and available quality counts. Dedicated project forms create or revise private drafts and resubmit staff corrections. Approved imagery, construction data, and media/document sections remain open. |
| Inventory, prices and availability | Scoped paginated inventory table with typed measurements, filters, recent observations and a 30-day availability freshness rule. Individual price and availability forms create private proposals. Dedicated history views, bulk submissions, unit creation/editing, validation preview, and matrix layout remain open. |
| Submissions and staff review | Scoped submission records, project draft editing, revision-bound updates and eligible draft cancellation. Staff review displays recent decisions, current project values and the submitter’s current membership. Review assignment and application of accepted proposals to catalogue records remain open. |
| Notifications | Persisted in-app notices for invitation acceptance, membership changes and proposal decisions. The inbox enforces current recipient, organization and project access. Email, stale inventory alerts and hosted acceptance remain open. |
| Verification | The [organization integration test](../tests/organization-team.test.ts) exercises the migrated database with synthetic identities, including matching verified email, expiry, rotation, replay, tenant and project isolation, scope changes, suspension, revocation, audit records, notification isolation, and observation proposals. PGlite uses a local connection and does not establish multi-connection or hosted Auth behavior. The workspace dependency install was restored with `npm ci --offline` from the existing lockfile. The suite has 55 passing tests. TypeScript, lint, the Next.js production build and the Git whitespace check passed in the workspace. |

The team and proposal migration is local. Hosted migration application, actual email delivery, Supabase Auth and Storage, staging, and authenticated browser journeys remain unverified. The next implementation task is to add selected-unit bulk inventory proposals with a server-side validation preview and revision-bound staff application to dated observations. Developer import, document, media, enquiry and automated quality workflows remain open.

## Earlier foundation at 33d1af7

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

## Earlier handoff at 33d1af7

Implement the organization team invitation and membership lifecycle first: secure hashed single-use expiring invitations, exact-email acceptance, constrained role assignment, revocation, suspension, membership history and protection for the last owner. Then build the organization team UI and verify cross-organization denial in PGlite. Follow with dedicated project/inventory/pricing/availability workspaces that turn approved proposals into controlled operations. Keep hosted acceptance blocked until authorized staging credentials and Storage are available.
