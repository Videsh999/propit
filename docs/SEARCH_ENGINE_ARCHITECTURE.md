# Search engine architecture

Discovery uses the existing catalogue repository and spatial indexes. Next.js handlers validate filters with Zod, query the published snapshot in production, and return bounded listing and map representations. Multiple localities are unioned. Radius, polygon and viewport constrain spatial candidates. Buy filters use asking price and rent filters use monthly rent. Zustand, URL synchronization and TanStack Query already coordinate the UI.

The local natural-language parser proposes filters or assistant intent. Location resolution may use the configured provider. Unresolved text needs an honest fallback. Validate future ranking with licensed, representative inventory and preserve filter state when suggesting a relaxation.
