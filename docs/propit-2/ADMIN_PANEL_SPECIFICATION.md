# PropIT Command Center

The initial staff workload is reviewing property submissions. The shell includes a responsive navigational sidebar, accessible forms, paginated queues, and server-derived counts for pending, approved and rejected submissions. Dates and ownership of decisions are recorded by the database.

| View | Initial behavior |
| --- | --- |
| Listing review | Status filter, submitted listing summary, queue counts, review decision and reason. Pending submissions can be approved or rejected once |
| Published source | Current Hyderabad snapshot metadata plus counts of included listings, projects and developers |
| Review history | Newest decisions first with actor ID, listing reference, old and new status, reason and timestamp |

Operations administrators can use all three views. Property managers review listings and see the queue. Data analysts see published source metadata only. Assignment is through controlled database administration during staging. Operations do not return saved searches, credentials, raw contact fields or full submitted payloads. This is an intake review, with document and ownership review still a later workflow.

Expand in separate releases: executive reporting, users, projects, developer teams, verification, CRM, finance, CMS, ingestion, map operations, AI operations, campaigns, support, audit and flags. Each module requires data definitions and working permission boundaries before navigation is exposed. Bulk actions, exports, privileged grants and financial adjustments require their own audit and approval design. Never substitute demonstration counts for operational metrics.
