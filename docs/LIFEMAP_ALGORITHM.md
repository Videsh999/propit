# LifeMap algorithm

The existing Livable Zone uses the intersection of distance circles centred on lifestyle anchors. Each requested radius is interpreted in kilometres. A home satisfies the anchors when its Haversine distance to every anchor is within the corresponding limit. The zone endpoint returns geometry, bounds, matching listings, locality counts and a relaxation when there are no matches.

Road travel times and mode-specific isochrones require a suitable provider, methodology and date/time assumptions. A circle represents straight-line distance even when the UI also displays estimated travel minutes.
