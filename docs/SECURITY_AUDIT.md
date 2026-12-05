# Phase 1 security audit

The baseline is development commit `0f62a26`. The dependency advisory check reported zero known production vulnerabilities for the audited lockfile. Local SQL and HTTP checks covered RLS, approved catalogue visibility, staff role revocation, second-factor permission checks, append-only listing decisions for ordinary staff, request validation, origin checking, security headers and rate limits. Read-only dashboard inspection confirmed RLS on the five hosted application tables and six public policies. Custom SMTP was disabled, and the staff schema was absent from the schema picker. Grants, routines and end-to-end hosted login were outside that dashboard check.

| Priority | Area | Finding and acceptance work |
| --- | --- | --- |
| Critical | Identity and organization boundaries | Customer data uses owner rules. The Command Center requires AAL2 and current database permissions. Developer membership and per-organization permissions are pending. Verify authenticated, anonymous, revoked and cross-organization access at the storage, RPC and route boundaries. |
| Critical | Hosted identity and recovery | Email links and OAuth have application paths. SMTP delivery, Google provider setup, phone OTP and privileged recovery need real staging validation. Test initial signup, address verification, expiry, resend, account recovery, signout and device/session removal. |
| High | Data publication | Pending listing data stays private and publication is restricted to an operator. Create per-field provenance, approval and visibility rules for future inventory. Inspect unpublished snapshot access and verify approved fields before enabling customer traffic. |
| High | Documents and uploads | The repository has no private document storage workflow. Add allowed sizes/types, content inspection, quarantine and short-lived signed access to scoped files. Add negative tests for uploads and cross-organization access. |
| High | Auditability | Staff listing decisions persist actor, record, time, outcome and reason. Record actor role, request ID, relevant previous and updated values for subsequent workflows, plus grant, invitation, publication and sensitive access events. Apply redaction and retention policies. |
| High | Recovery | Rehearse additive migrations and recovery against staging data. Verify restore capability with a separate database and measure recovery before a production schema change. |
| Medium | Browser and service boundaries | CSP uses per-response nonces, with the app's current map/PDF and external-media exceptions. Mutations validate origins and payloads. Narrow permitted asset origins as provider inventory is finalized. Verify previews and attachment rendering when storage is added. |
| Medium | Monitoring | Health checks and application failures are available in part. Add sanitized, correlated metrics for auth, imports, storage, API latency and protected workflow errors. Check that keys, contacts, document paths and raw prompts stay out of logs. |

Configuration details are in [Production setup](PRODUCTION.md) and enforcement conventions are in the [security model](propit-2/SECURITY_MODEL.md).
