# Customer workspace

The current profile shows saved homes, saved projects, comparisons, recent listings and saved searches. The account API synchronizes state with version checks and owner-scoped Supabase policies. Anonymous and demo state stays in the browser. Account changes clear private state associated with the previous account.

Financial tools hold inputs in component memory. There is no saved scenario storage yet. Named shortlists, notification preferences, visit and enquiry tracking, and account onboarding require separate flows and test coverage. Keep financial values private and enforce ownership at the storage and API boundaries.
