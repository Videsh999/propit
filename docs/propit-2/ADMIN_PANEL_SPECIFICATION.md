# PropIT Command Center

The initial staff workload is reviewing property submissions. The shell includes a responsive navigational sidebar, accessible forms, paginated queues, and server-derived counts for pending, approved and rejected submissions. Dates and ownership of decisions are recorded by the database.

| View | Initial behavior |
| --- | --- |
| Listing review | Status filter, submitted listing summary, queue counts, review decision and reason. Pending submissions can be approved or rejected once |
| Published source | Current Hyderabad snapshot metadata plus counts of included listings, projects and developers |
| Review history | Newest decisions first with actor ID, listing reference, old and new status, reason and timestamp |

Operations administrators can use all three views. Property managers review listings and see the queue. Data analysts see published source metadata only. Assignment is through controlled database administration during staging. Operations do not return saved searches, credentials, raw contact fields or full submitted payloads. This is an intake review, with document and ownership review still a later workflow.

Expand in separate releases: executive reporting, users, projects, developer teams, verification, CRM, finance, CMS, ingestion, map operations, AI operations, campaigns, support, audit and flags. Each module requires data definitions and working permission boundaries before navigation is exposed. Bulk actions, exports, privileged grants and financial adjustments require their own audit and approval design. Never substitute demonstration counts for operational metrics.

## Running the first slice in an isolated environment

1. Connect the app to a local or staging Supabase project with its own publishable key, callback URLs and email delivery. Use `PROPIT_MODE=preview` on a local or Vercel Preview deployment for staff testing.
2. Apply `202611210001_customer_platform.sql` followed by `20261204194054_propit_operations.sql` to the isolated database. Confirm that `propit_ops` is absent from the Data API exposed schemas. No staff accounts are created by the migration.
3. Create an owned test user through Supabase Auth. As a database operator, assign the known test user's UUID. Substitute the real staging UUID for the placeholder.

   ```sql
   insert into propit_ops.staff_assignments (user_id, role)
   values ('<staging-test-user-uuid>', 'operations_administrator');
   ```

4. Open `/admin`, sign in, and verify the authenticator code. Submit a labelled fixture through `/sell` with an owned test account. Verify the staff decision, the seller's persisted status and the audit record. Check that revoking the assignment denies access even with an existing MFA session.

The PGlite regression checks database role and MFA policy, pagination, atomic writes and record isolation. Authenticator enrolment and cookie refresh still need an end-to-end run through the real Supabase service before hosted release.
