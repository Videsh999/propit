"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { ArrowUpRight, Bath, BedDouble, ChevronDown, ChevronLeft, ChevronRight, Grid2X2, Heart, MapPin, SlidersHorizontal } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { AnchorsPanel } from "@/components/anchors/anchors-panel";
import { FilterBar } from "@/components/filters/filter-bar";
import { LocalityFilter } from "@/components/filters/locality-filter";
import { LocalityPanel } from "@/components/locality/locality-panel";
import { PropertyPreview } from "@/components/property/property-preview";
import { LocalityBreakdown } from "@/components/property/locality-breakdown";
import { CompareToggle } from "@/components/compare/compare-toggle";
import { Img } from "@/components/ui/img";
import { QualityBadge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/button";
import { activeFilterCount } from "@/lib/data/filters";
import { formatArea, formatCount, formatPrice, formatPriceSqft, formatRent, possessionLabel, propertyTypeLabel } from "@/lib/format";
import { BudgetMeter } from "@/components/filters/budget-meter";
import { AMENITIES } from "@/lib/data/developers";
import { selectSearchLocalities } from "@/lib/map/select-localities";
import type { MapProject } from "@/components/map/propit-map";
import { usePoiViewport } from "@/lib/hooks/use-poi-viewport";
import { useProperties, useZone, type PropertiesResponse } from "@/lib/hooks/use-properties";
import { useSelectedProperty } from "@/lib/hooks/use-selected-property";
import { filtersToParams, useDiscovery } from "@/store/discovery";
import type { ListingType, Locality, PropertyFilters, ScoredProperty } from "@/types";
import styles from "./hero.module.css";

const PropitMap = dynamic(() => import("@/components/map/propit-map").then((module) => module.PropitMap), {
  ssr: false,
  loading: () => <div className={styles.mapPlaceholder} role="status">Loading Hyderabad map…</div>,
});

type LocalityLite = Pick<Locality, "slug" | "name" | "center" | "boundary" | "avgPriceSqft">;

const EMPTY_POINTS: PropertiesResponse["points"] = [];
const SORTS = [["relevance", "Most relevant"], ["fit", "Best fit"], ["price_asc", "Price: low to high"], ["price_desc", "Price: high to low"], ["area_desc", "Largest first"], ["newest", "Newest"]] as const;

export function Hero({ localities, mapProjects, initialResults, sample, prime, projects, children }: {
  localities: LocalityLite[];
  mapProjects: (MapProject & { localityId: string; developerName?: string })[];
  initialResults: PropertiesResponse;
  sample: boolean;
  prime: ReactNode;
  projects: ReactNode;
  children?: ReactNode;
}) {
  const projectById = useMemo(() => new Map(mapProjects.map(project => [project.id, project])), [mapProjects]);
  const {
    filters, setFilters, resetFilters, anchors, radius, polygon, useBounds, sort,
    setBounds, selectedLocalitySlug, selectedPropertyId,
    filtersOpen, setFiltersOpen, select, layers, flyTo, setSort,
  } = useDiscovery(useShallow((s) => ({
    filters: s.filters, setFilters: s.setFilters, resetFilters: s.resetFilters,
    anchors: s.anchors, radius: s.radius, polygon: s.polygon, useBounds: s.useBounds, sort: s.sort,
    setBounds: s.setBounds, selectedLocalitySlug: s.selectedLocalitySlug,
    selectedPropertyId: s.selectedPropertyId, filtersOpen: s.filtersOpen, setFiltersOpen: s.setFiltersOpen,
    select: s.select, layers: s.layers, flyTo: s.flyTo, setSort: s.setSort,
  })));
  const filterCount = activeFilterCount(filters);
  const isDefault = filters.listingType === "buy" && !filterCount
    && !anchors.length && !radius && !polygon && !useBounds && sort === "relevance";
  const { data, isPlaceholderData, isError, refetch } = useProperties({ limit: 6, initialData: isDefault ? initialResults : undefined });
  const { data: zone } = useZone();
  const { data: pois } = usePoiViewport(Object.entries(layers).some(([name, enabled]) =>
    enabled && !["localities", "projects", "priceHeat"].includes(name)));
  const results = isDefault ? initialResults : data;
  const updating = !isDefault && (!data || isPlaceholderData) && !isError;
  const preview = useSelectedProperty(isPlaceholderData && !isDefault ? undefined : results?.items);
  const searchHref = `/search?${filtersToParams(filters, anchors, radius)}`;
  const currentLocality = filters.localitySlugs.length === 1 ? filters.localitySlugs[0] : "";

  const focusedLocality = localities.find(({ slug }) => slug === currentLocality);
  const selectedNames = localities.filter(({ slug }) => filters.localitySlugs.includes(slug)).map(({ name }) => name);
  const mapLocalities = useMemo(() => filters.localitySlugs.length
    ? localities.filter(({ slug }) => filters.localitySlugs.includes(slug))
    : localities, [filters.localitySlugs, localities]);
  const scopedProjects = useMemo(() => filters.localitySlugs.length
    ? mapProjects.filter(({ localityId }) => mapLocalities.some(({ slug }) => localityId === `loc_${slug}`))
    : mapProjects, [filters.localitySlugs.length, mapLocalities, mapProjects]);
  const mapCount = updating ? "Updating homes…" : results
    ? `${formatCount(results.total)} ${results.total === 1 ? "home" : "homes"}`
    : isError ? "Homes unavailable" : "Finding homes…";

  function chooseListing(listingType: ListingType) {
    if (listingType === filters.listingType) return;
    select(null);
    setFilters({ listingType, priceMin: null, priceMax: null });
  }

  function resetBrowsing() {
    resetFilters();
    selectSearchLocalities([], localities);
    setSort("relevance");
  }

  return (
    <div className={styles.page}>
      <section id="home-map" className={styles.map} aria-labelledby="home-title">
        <aside className={styles.mapControls} aria-label="Map filters and localities">
          <div className={styles.searchPanel} role="group" aria-label="Map property filters">
            <div className={styles.searchHeading}>
              <h1 id="home-title">Find a home in Hyderabad</h1>
            </div>
            <div className={styles.listingTabs} aria-label="Listing type">
              {(["buy", "rent"] as const).map((type) => (
                <button key={type} onClick={() => chooseListing(type)} aria-pressed={filters.listingType === type}>
                  {type === "buy" ? "Buy" : "Rent"}
                </button>
              ))}
            </div>
            <div className={styles.searchRow}>
              <div className={styles.searchInput}><LocalityFilter items={localities} value={filters.localitySlugs}
                onChange={slugs => selectSearchLocalities(slugs, localities)} /></div>
              <BudgetMeter />
              <div className={styles.selectWrap}>
                <select aria-label="Bedrooms" value={filters.bedrooms.length > 1 ? "multiple" : filters.bedrooms[0] ?? ""} onChange={(event) => setFilters({ bedrooms: event.target.value ? [Number(event.target.value)] : [] })}>
                  <BedroomOptions filters={filters} />
                </select>
                <ChevronDown size={14} aria-hidden="true" />
              </div>
              <button className={styles.filterButton} onClick={() => setFiltersOpen(true)} aria-expanded={filtersOpen} aria-label="Advanced filters">
                <SlidersHorizontal size={16} /> <span className={styles.filterLabel}>Filters</span> {filterCount > 0 && <span className={styles.filterCount}>{filterCount}</span>}
              </button>
            </div>
          </div>
          <div className={styles.sidebarScroll}>
            <div className={styles.railResults}>
              <div className={styles.railResultHeader}>
                <p aria-live="polite">{mapCount}<span>{selectedNames.join(", ") || "Across Hyderabad"}</span></p>
                <Link href={searchHref}>View all</Link>
              </div>
              {!isError && results?.items.slice(0, 2).map((property) => (
                <button key={property.id} type="button" className={styles.railHome}
                  aria-pressed={selectedPropertyId === property.id} aria-label={`Show ${property.title}, ${property.address}, on map`}
                  onClick={() => { select(property.id, property); flyTo(property.location, 15.2); }}>
                  <Img src={property.images[0]?.url ?? ""} alt="" className={styles.railImage} sizes="72px" />
                  <span className={styles.railHomeInfo}>
                    <strong>{property.listingType === "rent" && property.rentMonthly ? formatRent(property.rentMonthly) : formatPrice(property.price)}</strong>
                    <span>{property.title}</span>
                    <small>{property.address.split(",").at(-2)?.trim() ?? "Hyderabad"} · {formatArea(property.builtupAreaSqft)}</small>
                  </span>
                  <MapPin size={15} aria-hidden="true" className={styles.railPin} />
                </button>
              ))}
              {isError && <button className={styles.railRetry} onClick={() => void refetch()}>Refresh properties</button>}
              {!updating && results?.items.length === 0 && <button className={styles.railRetry} onClick={resetBrowsing}>No matches. Clear filters</button>}
            </div>
          </div>
        </aside>
        <div className={styles.mapViewport}>
          <div className={styles.mapCanvas}>
            <PropitMap
              localityScope={focusedLocality}
              scrollZoom={false}
              cooperativeGestures
              points={updating ? EMPTY_POINTS : results?.points ?? EMPTY_POINTS}
              contextPoints={updating ? undefined : results?.contextPoints}
              localityCounts={updating ? undefined : results?.localityCounts}
              projects={scopedProjects}
              localities={mapLocalities}
              pois={pois.places}
              zone={zone?.zone}
              onBoundsChange={setBounds}
            />
          </div>
          <div className={styles.mapFooter}>
            {layers.priceHeat && layers.localities && (
              <div className={styles.legend}>
                <span>Price per sq.ft</span>
                <span aria-hidden="true" className={styles.legendScale} />
                <span>Lower to higher</span>
              </div>
            )}
          </div>
          <AnimatePresence>{selectedLocalitySlug && <LocalityPanel />}</AnimatePresence>
          <AnimatePresence><AnchorsPanel /></AnimatePresence>
          <AnimatePresence>
            {selectedPropertyId && (
              <PropertyPreview key={selectedPropertyId} sample={sample} error={preview.isError} onRetry={() => void preview.refetch()}
                className="bottom-[76px] max-h-[min(480px,calc(100%-88px))] max-sm:fixed max-sm:max-h-[calc(100dvh-156px)] [@media(max-height:570px)]:fixed [@media(max-height:570px)]:max-h-[calc(100dvh-156px)]" />
            )}
          </AnimatePresence>
          <Link className={styles.browseLink} href="#explore"><Grid2X2 size={15} aria-hidden="true" /> Browse homes</Link>
        </div>
      </section>
      <FilterBar hideInline />

      <div className={styles.explore}>
        <section id="explore" aria-labelledby="explore-title">
          <div className={styles.sectionHeader}>
            <h2 id="explore-title">{filters.listingType === "buy" ? "Homes for sale" : "Homes for rent"}</h2>
            <Link href={searchHref} className={styles.textLink}>Explore all homes</Link>
          </div>
          <div className={styles.resultOptions} role="group" aria-label="Property browsing options">
            <label><span>Sort by</span><div className={styles.optionSelect}><select aria-label="Property sort order" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><ChevronDown size={13} aria-hidden="true" /></div></label>
            <div className={styles.optionActions}>
              {(filterCount > 0 || sort !== "relevance") && <button type="button" onClick={resetBrowsing}>Reset</button>}
            </div>
          </div>
          <p className={styles.resultsSummary} role="status">{mapCount}{selectedNames.length ? ` in ${selectedNames.join(", ")}` : " across Hyderabad"} · {updating ? "Refreshing properties" : `Showing ${results?.items.length ?? 0} ${results?.items.length === 1 ? "property" : "properties"}`}</p>
          {!updating && !isError && results && filters.localitySlugs.length > 1 && (
            <div className="mb-5"><LocalityBreakdown localities={mapLocalities} counts={results.localityCounts} /></div>
          )}
          <div className={styles.results} aria-busy={updating}>
            {isError ? (
              <div className={styles.empty}>Couldn’t refresh homes. <button onClick={() => refetch()}>Try again</button></div>
            ) : results?.items.length === 0 ? (
              <div className={styles.empty}>No homes match this search. <button onClick={resetBrowsing}>Clear filters</button></div>
            ) : results?.items.map((property) => (
              <HomeCard key={property.id} property={property} sample={sample} project={property.projectId ? projectById.get(property.projectId) : undefined} />
            ))}
          </div>
        </section>
        {prime}
        {projects}
        {children}
      </div>
    </div>
  );
}
function HomeCard({ property, project, sample }: {
  property: ScoredProperty;
  project?: { name: string; developerName?: string };
  sample: boolean;
}) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const photoCount = property.images.length;
  const currentIndex = photoCount ? photoIndex % photoCount : 0;
  const photo = property.images[currentIndex];
  const isSaved = useDiscovery(state => state.savedIds.includes(property.id));
  const toggleSaved = useDiscovery(state => state.toggleSaved);
  const isSale = property.listingType === "buy";
  const price = isSale
    ? property.price > 0 ? formatPrice(property.price) : "Price on request"
    : property.rentMonthly ? formatRent(property.rentMonthly) : "Rent on request";
  const rate = isSale && property.pricePerSqft > 0 && property.pricePerSqftBasis !== "legacy_unknown"
    ? formatPriceSqft(property.pricePerSqft, property.pricePerSqftBasis)
    : null;
  const isPlot = property.propertyType === "plot";
  const amenities = property.amenities.map((slug) => AMENITIES.find((amenity) => amenity.slug === slug)?.name ?? slug);
  return (
    <article className={styles.card}>
        <div className={styles.cardVisual}>
          <Img key={photo?.url} src={photo?.url ?? ""} alt={photo?.alt ?? (sample && photo ? "Illustrative property photo" : photo?.roomTag ?? "")} className={styles.cardImage} sizes="(max-width: 640px) 95vw, (max-width: 900px) 48vw, 32vw" />
          {sample && <span className={styles.cardBadge}>Demo listing</span>}
          {photoCount > 1 && (
            <div className={styles.photoControls} role="group" aria-label={`Photos for ${property.title}`}>
              <button type="button" onClick={() => setPhotoIndex((currentIndex + photoCount - 1) % photoCount)} aria-label="Previous photo"><ChevronLeft size={15} aria-hidden="true" /></button>
              <span className="tnum" role="status" aria-label={`Photo ${currentIndex + 1} of ${photoCount}`}>{currentIndex + 1}/{photoCount}</span>
              <button type="button" onClick={() => setPhotoIndex((currentIndex + 1) % photoCount)} aria-label="Next photo"><ChevronRight size={15} aria-hidden="true" /></button>
            </div>
          )}
        </div>
        <div className={styles.cardBody}>
          <div className={styles.cardPricing}>
            <strong className="tnum">{price}</strong>
            {rate && <span className="tnum">{rate}</span>}
          </div>
          <h3 className={styles.cardTitle}>{property.title}</h3>
          <p className={styles.address}>{property.address}</p>
          {project && <p className={styles.address}>{[project.name, project.developerName].filter(Boolean).join(" · ")}</p>}
          <p className={styles.cardFacts}>
            {property.bedrooms > 0 && <span><BedDouble size={14} aria-hidden="true" /> {property.bedrooms} BHK</span>}
            {property.bathrooms > 0 && <span><Bath size={14} aria-hidden="true" /> {property.bathrooms} {property.bathrooms === 1 ? "bath" : "baths"}</span>}
            <span>{propertyTypeLabel(property.propertyType)}</span>
          </p>
          <dl className={styles.cardAreas}>
            <div><dt>{isPlot ? "Plot area" : "Built-up"}</dt><dd>{formatArea(property.builtupAreaSqft)}</dd></div>
            {!isPlot && <div><dt>Carpet area</dt><dd>{formatArea(property.carpetAreaSqft)}</dd></div>}
            {!isPlot && property.superBuiltupAreaSqft != null && <div><dt>Super built-up</dt><dd>{formatArea(property.superBuiltupAreaSqft)}</dd></div>}
          </dl>
          <div className={styles.cardStatus}>
            <span>{possessionLabel(property.possession)}</span>
            {!sample && <QualityBadge quality={property.dataQuality} />}
            {property.fitBreakdown.length > 0 && <span className="tnum">Lifestyle fit {property.fitScore}/100</span>}
          </div>
          {amenities.length > 0 && <p className={styles.cardAmenities}>{amenities.slice(0, 2).join(" · ")}{amenities.length > 2 && ` · +${amenities.length - 2} more`}</p>}
          <Link href={`/property/${property.slug}`} className={styles.cardDetailsLink} aria-label={`View details for ${property.title}`}>
            View property details <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </div>
      <div className="absolute right-2 top-2 z-[2] flex gap-1.5">
        <IconButton aria-label={isSaved ? "Remove from saved" : "Save this home"} aria-pressed={isSaved} onClick={() => toggleSaved(property.id)}>
          <Heart size={16} aria-hidden="true" fill={isSaved ? "currentColor" : "none"} />
        </IconButton>
        <CompareToggle id={property.id} compact className="size-11 px-0" />
      </div>
    </article>
  );
}

function BedroomOptions({ filters }: { filters: PropertyFilters }) {
  return <>
    <option value="">BHK</option>
    {[0, 1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value === 0 ? "Studio" : value === 5 ? "5+ BHK" : `${value} BHK`}</option>)}
    {filters.bedrooms.length > 1 && <option value="multiple" disabled>Multiple BHK</option>}
  </>;
}
