import { ORR_BBOX } from "@/lib/map/viewport";
import { useDiscovery } from "@/store/discovery";
import type { Locality } from "@/types";

export function selectSearchLocalities(slugs: string[], localities: Pick<Locality, "slug" | "center">[]) {
  const state = useDiscovery.getState();
  state.select(null);
  state.selectLocality(null);
  state.setDrawMode("none");
  state.setRadius(null);
  state.setPolygon(null);
  state.setUseBounds(false);
  state.setFilters({ localitySlugs: slugs });

  const centers = localities.filter(({ slug }) => slugs.includes(slug)).map(({ center }) => center);
  if (centers.length === 1) {
    state.flyTo(centers[0], 13.2);
  } else if (centers.length > 1) {
    state.fitBounds({
      west: Math.min(...centers.map(point => point.lng)) - 0.012,
      east: Math.max(...centers.map(point => point.lng)) + 0.012,
      south: Math.min(...centers.map(point => point.lat)) - 0.012,
      north: Math.max(...centers.map(point => point.lat)) + 0.012,
    });
  } else {
    state.fitBounds(ORR_BBOX);
  }
}
