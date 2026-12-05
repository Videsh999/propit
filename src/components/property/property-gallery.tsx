"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Expand, Images, X } from "lucide-react";
import type { PropertyImage } from "@/types";
import { Img } from "@/components/ui/img";

const labelFor = (image: PropertyImage) => image.roomTag?.replaceAll("_", " ") || "Property";
const sourceFor = (image: PropertyImage) => image.classification === "developer_render" ? "Developer render"
  : image.classification === "conceptual_illustration" ? "Conceptual illustration"
  : image.classification === "photograph" ? "Photograph" : "Property image";

export function PropertyGallery({ title, images }: { title: string; images: PropertyImage[] }) {
  const [category, setCategory] = useState("All photos");
  const [active, setActive] = useState(0);
  const [viewerOpen, setViewerOpen] = useState(false);
  const touchStart = useRef<number | null>(null);
  const categories = useMemo(() => ["All photos", ...new Set(images.map(labelFor))], [images]);
  const visible = useMemo(() => category === "All photos" ? images : images.filter(image => labelFor(image) === category), [category, images]);
  const selected = visible[Math.min(active, Math.max(0, visible.length - 1))];
  const move = useCallback((step: number) => setActive(index => (index + step + visible.length) % visible.length), [visible.length]);

  useEffect(() => {
    if (!viewerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewerOpen(false);
      if (event.key === "ArrowLeft") move(-1);
      if (event.key === "ArrowRight") move(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewerOpen, move]);

  if (!images.length) return <section className="px-5 pt-6 md:px-8" aria-label="Property photographs">
    <div className="mx-auto grid min-h-64 max-w-[1440px] place-items-center overflow-hidden rounded-[var(--r-lg)] border border-line bg-raised px-6 text-center md:min-h-[420px]">
      <div><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-paper text-muted"><Images size={22} /></span>
        <h2 className="mt-4 text-lg font-semibold text-ink">Property photographs not provided</h2>
        <p className="mt-1 max-w-md text-sm text-muted">We’ll add approved photographs when they’re available. Property details remain available below.</p>
      </div>
    </div>
  </section>;

  return <section className="px-5 pt-6 md:px-8" aria-label="Property photographs">
    <div className="mx-auto max-w-[1440px]">
      {categories.length > 2 && <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter photos by room or category">
        {categories.map(item => <button key={item} type="button" aria-pressed={category === item} onClick={() => { setCategory(item); setActive(0); }}
          className={`min-h-10 shrink-0 rounded-full border px-4 text-sm ${category === item ? "border-forest bg-forest text-white" : "border-line bg-paper text-muted hover:text-ink"}`}>{item}</button>)}
      </div>}
      <div className="grid gap-2 md:grid-cols-[2fr_1fr]">
        <div className="relative overflow-hidden rounded-[var(--r-lg)] shadow-e2" onTouchStart={event => { touchStart.current = event.touches[0]?.clientX ?? null; }} onTouchEnd={event => {
          const end = event.changedTouches[0]?.clientX;
          if (touchStart.current != null && end != null && Math.abs(end - touchStart.current) > 48) move(end < touchStart.current ? 1 : -1);
          touchStart.current = null;
        }}>
          <button type="button" onClick={() => setViewerOpen(true)} className="block w-full text-left" aria-label={`Open photo viewer, ${active + 1} of ${visible.length}`}>
            <Img src={selected.url} alt={selected.alt || selected.caption || `${title} — ${labelFor(selected)}`} seed={selected.assetId ?? `${title}-${active}`} className="aspect-[16/10] w-full" priority sizes="(max-width: 768px) 100vw, 66vw" />
          </button>
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/80 to-transparent p-3 pt-12 text-white sm:p-4 sm:pt-14">
            <div className="min-w-0"><p className="truncate text-sm font-medium">{selected.caption || labelFor(selected)}</p>
              <p className="mt-0.5 text-xs text-white/75">{sourceFor(selected)} · {active + 1} of {visible.length}</p></div>
            <div className="flex shrink-0 gap-1"><button type="button" aria-label="Previous photo" onClick={() => move(-1)} className="grid size-10 place-items-center rounded-full bg-black/55"><ChevronLeft size={20} /></button>
              <button type="button" aria-label="Next photo" onClick={() => move(1)} className="grid size-10 place-items-center rounded-full bg-black/55"><ChevronRight size={20} /></button>
              <button type="button" aria-label="View all photos fullscreen" onClick={() => setViewerOpen(true)} className="grid size-10 place-items-center rounded-full bg-black/55"><Expand size={17} /></button></div>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2 md:grid-cols-2">
          {visible.slice(0, 4).map((image, index) => <button key={`${image.assetId ?? image.url}-${image.version ?? 0}`} type="button" onClick={() => setActive(index)} aria-pressed={active === index}
            aria-label={`View ${image.caption || labelFor(image)}`} className={`overflow-hidden rounded-[var(--r-md)] ${active === index ? "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--paper)]" : "opacity-85 hover:opacity-100"}`}>
            <Img src={image.url} alt={image.alt || image.caption || `${title} — ${labelFor(image)}`} seed={image.assetId ?? `${title}-thumb-${index}`} className="aspect-[4/3] w-full" sizes="(max-width: 768px) 25vw, 20vw" />
          </button>)}
        </div>
      </div>
      {visible.length > 1 && <button type="button" onClick={() => setViewerOpen(true)} className="mt-3 min-h-10 rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink hover:bg-raised">View all {images.length} photos</button>}
    </div>
    {viewerOpen && <div role="dialog" aria-modal="true" aria-label={`${title} photo gallery`} className="fixed inset-0 z-[100] grid grid-rows-[auto_1fr_auto] bg-[#101310] p-3 text-white sm:p-5">
      <div className="flex items-center justify-between gap-4"><div className="min-w-0"><p className="truncate font-semibold">{title}</p><p className="text-xs text-white/65">{selected.caption || labelFor(selected)} · {sourceFor(selected)} · {active + 1} of {visible.length}</p></div>
        <button type="button" autoFocus onClick={() => setViewerOpen(false)} aria-label="Close photo gallery" className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10"><X size={20} /></button></div>
      <div className="relative my-3 grid min-h-0 place-items-center" onTouchStart={event => { touchStart.current = event.touches[0]?.clientX ?? null; }} onTouchEnd={event => {
        const end = event.changedTouches[0]?.clientX;
        if (touchStart.current != null && end != null && Math.abs(end - touchStart.current) > 48) move(end < touchStart.current ? 1 : -1);
        touchStart.current = null;
      }}>
        <Img src={selected.url} alt={selected.alt || selected.caption || `${title} — ${labelFor(selected)}`} seed={selected.assetId ?? `${title}-full-${active}`} className="h-full max-h-full w-full max-w-6xl [&_img]:object-contain" sizes="100vw" />
        {visible.length > 1 && <><button type="button" onClick={() => move(-1)} aria-label="Previous photo" className="absolute left-1 grid size-11 place-items-center rounded-full bg-black/60 sm:left-4"><ChevronLeft /></button>
          <button type="button" onClick={() => move(1)} aria-label="Next photo" className="absolute right-1 grid size-11 place-items-center rounded-full bg-black/60 sm:right-4"><ChevronRight /></button></>}
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Photo thumbnails">{visible.map((image, index) => <button key={`${image.assetId ?? image.url}-${image.version ?? 0}`} type="button" onClick={() => setActive(index)} aria-label={`Photo ${index + 1}`} aria-current={index === active}
        className={`w-20 shrink-0 overflow-hidden rounded-lg ${index === active ? "ring-2 ring-white" : "opacity-65"}`}><Img src={image.url} alt="" seed={`thumb-${image.assetId ?? index}`} className="aspect-[4/3] w-full" sizes="80px" /></button>)}</div>
    </div>}
  </section>;
}
