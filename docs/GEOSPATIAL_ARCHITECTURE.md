# Geospatial architecture

MapLibre renders a vector basemap with raster and ground fallbacks, locally served workers and glyphs, and bounded result layers. The current catalogue uses an in-memory grid for candidate selection followed by geographic filters. Coordinates are longitude and latitude in GeoJSON with explicit kilometres for radius operations.

Future PostGIS queries and authoritative map layers need versioned geometry, valid coordinates, attribution, licensed feeds and result parity against the existing bounded queries. Network travel limits need routed coverage and distinct labels for missing and estimated information.
