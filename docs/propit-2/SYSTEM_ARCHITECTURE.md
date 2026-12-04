# System architecture

Keep the Next.js modular monolith. Modules own policy and validation. Page and route code delegates to server data-access modules. Use the customer's Supabase token where row-level security or operation-scoped authorization applies. Backend credentials remain limited to administrative jobs and existing request protection.

```mermaid
flowchart LR
  UI[Customer and staff routes] --> DAL[Server data access]
  DAL --> AUTH[Supabase Auth]
  DAL --> DB[Postgres and narrow RPCs]
  UI --> MAP[MapLibre and fallback basemaps]
  DAL --> CAT[Approved catalog and spatial indexes]
  CAT --> DB
  DAL --> PROVIDERS[Geocoding, routing and AI adapters]
  DB --> AUDIT[Staff decision history]
```

First staff slice: `/admin` checks the verified user's role, then asks Supabase for a second-factor challenge when required. Read and review operations enforce permissions again inside PostgreSQL. Return small, typed projections. Dedicated local and staging databases allow real end-to-end auth testing without changing production. Public demo mode keeps customer and staff operations unavailable.

Keep external integrations behind adapters with timeout, validation and coverage metadata. Introduce PostGIS, vector retrieval, queues or object processing when the data and workload warrant them. Keep Web APIs compatible with existing clients, and own versioned contracts for future source imports and workforce membership.
