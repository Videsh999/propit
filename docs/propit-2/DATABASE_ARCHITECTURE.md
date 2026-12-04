# Database architecture

Active baseline tables are `catalog_snapshots`, `customer_states`, `viewing_requests`, `listing_submissions` and `private.request_budgets`. Retain existing RLS, signatures and saved-state formats.

The first additive migration introduces the non-exposed `propit_ops` schema for staff assignments, role permissions and review events. Existing listing rows remain the source of truth. Use ordered indexes for review and audit pagination. Staff review locks one row and updates its existing status in the same transaction as the audit append. The source screen reads current published snapshot metadata without returning the payload or drafts.

Next model domains:

| Domain | Normalize when ready |
| --- | --- |
| Workforce and collaboration | Organizations, invitations, membership, scoped permissions and workspace grants |
| Inventory | Stable property and unit IDs, developer/project/phase/tower/floor relationships, time-stamped listings, plans and media |
| Source governance | Source registry, imports, field-level provenance, evidence and review history |
| Verification | Private documents and versions, scoped cases, checks, ownership claims and passport views |
| Marketplace | Requirements, offers, visits, communications, payments and immutable reconciliation entries |

Avoid duplicate records by mapping existing IDs forward and testing import idempotency. Keep sample data separate. Establish staging backups before migrations, record each application, and review locks and rollback procedures. Reconcile the earlier manually applied migration before any hosted push.
