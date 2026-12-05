"use client";

import Link from "next/link";
import { Bath, BedDouble, Car, Heart, MapPin } from "lucide-react";
import { CompareToggle } from "@/components/compare/compare-toggle";
import { Img } from "@/components/ui/img";
import { QualityBadge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/button";
import { useDiscovery } from "@/store/discovery";
import { formatArea, formatPrice, formatPriceSqft, formatRent, stockLabel, possessionLabel, propertyTypeLabel } from "@/lib/format";
import { fitLabel } from "@/lib/scoring/fit";
import type { ScoredProperty } from "@/types";
import { cn } from "@/lib/utils";

export function PropertyCard({
  property,
  localityName,
  project,
  sample,
  compact = false,
}: {
  property: ScoredProperty;
  localityName?: string;
  project?: { name: string; developerName?: string };
  sample: boolean;
  compact?: boolean;
}) {
  const { hover, select, hoveredPropertyId, selectedPropertyId, toggleSaved, savedIds, flyTo, viewMode, setViewMode } =
    useDiscovery();
  const isHovered = hoveredPropertyId === property.id;
  const isSelected = selectedPropertyId === property.id;
  const isSaved = savedIds.includes(property.id);
  const hasAnchors = property.fitBreakdown.length > 0;
  const fit = fitLabel(property.fitScore);
  const stock = sample ? null : stockLabel(property.stockStatus, property.stockObservedOn);
  const projectContext = [project?.name === property.title ? undefined : project?.name, project?.developerName].filter(Boolean).join(" · ");

  function showOnMap() {
    if (viewMode === "list") setViewMode("split");
    select(property.id, property);
    flyTo(property.location, 15.2, -180);
  }

  const isSale = property.listingType === "buy";
  const priceLabel = isSale
    ? property.price > 0 ? formatPrice(property.price) : "Price on request"
    : property.rentMonthly ? formatRent(property.rentMonthly) : "Rent on request";

  return (
    <article
      onMouseEnter={() => hover(property.id)}
      onMouseLeave={() => hover(null)}
      onClick={showOnMap}
      className={cn(
        "group relative cursor-pointer border-b border-line px-4 py-5 transition-colors duration-[160ms]",
        isSelected ? "bg-accent-wash" : isHovered ? "bg-paper" : "bg-raised",
      )}
    >
      <div className={cn("flex gap-3 sm:gap-4", compact && "sm:gap-3")}>
        <Img
          src={property.images[0]?.url ?? ""}
          alt=""
          seed={property.id}
          className={cn("shrink-0 rounded-[var(--r-md)]", compact ? "h-20 w-20 sm:w-24" : "h-24 w-24 sm:h-28 sm:w-36")}
          sizes="160px"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
                <Link
                  href={`/property/${property.slug}`}
                  onClick={(e) => e.stopPropagation()}
                  className="underline-offset-4 hover:underline"
                >
                  {property.title}
                </Link>
              </h3>
              <p className="mt-0.5 truncate text-[13px] text-muted">
                {localityName ?? property.address}
              </p>
              {projectContext && <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">{projectContext}</p>}
            </div>
            {hasAnchors && (
              <span
                title={`Fit ${property.fitScore}`}
                className={cn(
                  "tnum shrink-0 rounded-[var(--r-sm)] border px-1.5 py-0.5 text-[11px] font-semibold",
                  fit.tone === "strong"
                    ? "border-[var(--accent-line)] bg-[var(--accent-wash)] text-accent"
                    : fit.tone === "good"
                      ? "border-line bg-sunk text-ink"
                      : "border-line bg-transparent text-faint",
                )}
              >
                {property.fitScore}
              </span>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="tnum text-[17px] font-semibold tracking-tight text-ink">{priceLabel}</span>
            {isSale && property.pricePerSqft > 0 && property.pricePerSqftBasis !== "legacy_unknown" &&
              <span className="tnum text-[12px] text-faint">{formatPriceSqft(property.pricePerSqft, property.pricePerSqftBasis)}</span>}
          </div>

          {stock && <p className="mt-1 text-xs text-muted">{stock}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
            {property.bedrooms > 0 && (
              <span className="inline-flex items-center gap-1">
                  <BedDouble size={12} aria-hidden="true" strokeWidth={1.75} /> {property.bedrooms} BHK
              </span>
            )}
            {property.bathrooms > 0 && (
              <span className="inline-flex items-center gap-1">
                <Bath size={12} aria-hidden="true" strokeWidth={1.75} /> <span className="sr-only">Bathrooms </span>{property.bathrooms}
              </span>
            )}
            {property.parking > 0 && (
              <span className="inline-flex items-center gap-1">
                <Car size={12} aria-hidden="true" strokeWidth={1.75} /> <span className="sr-only">Parking spaces </span>{property.parking}
              </span>
            )}
            <span className="tnum">{formatArea(property.builtupAreaSqft)}</span>
            <span className="text-faint">{propertyTypeLabel(property.propertyType)}</span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {sample ? <span className="rounded-md border border-line px-2 py-1 text-[11px] font-medium text-muted">Demo listing</span>
              : <QualityBadge quality={property.dataQuality} />}
            <span className="text-xs text-muted">{possessionLabel(property.possession)}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
              <IconButton variant="quiet" aria-label="Show this home on the map" title="Show on map" onClick={event => { event.stopPropagation(); showOnMap(); }}>
                <MapPin size={16} aria-hidden="true" />
              </IconButton>
              <CompareToggle id={property.id} compact className="size-11 px-0" />
              <IconButton
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSaved(property.id);
                }}
                aria-label={isSaved ? "Remove from saved" : "Save this home"}
                aria-pressed={isSaved}
                className={cn(
                  "rounded-[var(--r-sm)]",
                  isSaved
                    ? "border-[var(--accent-line)] bg-[var(--accent-wash)] text-accent"
                    : "border-line bg-raised text-faint hover:text-ink",
                )}
              >
                <Heart size={15} aria-hidden="true" strokeWidth={1.75} fill={isSaved ? "currentColor" : "none"} />
              </IconButton>
          </div>

          {hasAnchors && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line pt-2 text-[11px] text-faint">
              {property.fitBreakdown.map((b) => (
                <span key={b.anchorId} className="tnum">
                  {b.label} {b.distanceKm} km
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
