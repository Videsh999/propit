# Security model

A signed-in identity does not imply staff access. Roles and permissions are maintained by database operators. A signed JWT with AAL2 and a current database permission are required for every protected operation. RLS and table grants preserve the existing owner-only customer boundary. Staff do not receive arbitrary table access or service-role credentials.

An invoker function on the Data API delegates to a narrow function in a non-exposed schema. Each privileged function enforces its own scope with a fixed search path. The queue returns an explicit projection and the mutation writes only a review status and coded audit information. There is no staff update/delete grant on audit history. A database owner is outside that application-level guarantee.

The public app retains origin checks, nonce CSP, request budgets and safe redirect targets. Next.js staff routes are dynamic and unindexed. Demo mode exposes no staff workflows. Use independent credentials and owned test accounts in staging. Run real AAL1/AAL2, revoked role, direct API, repeated write and customer isolation checks before release.

Later modules require organization-scoped authorization and tests, private storage, scanning, controlled signed links and an intentional retention policy. AI outputs may summarize evidence but cannot authorize access, contact someone or certify title. Payments need verified signed webhooks and idempotency. Review applicable privacy and real estate obligations with qualified professionals before opening those workflows.
