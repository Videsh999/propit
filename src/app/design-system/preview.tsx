"use client";

import { useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Feedback } from "@/components/ui/feedback";
import { PropertyCardSkeleton } from "@/components/ui/skeleton";

type Theme = "light" | "dark";

export function ComponentPreview() {
  const [theme, setTheme] = useState<Theme>("light");
  const [query, setQuery] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const closeToggle = () => dialogRef.current?.close();

  return (
    <main data-staff-workspace data-theme={theme} className="min-h-dvh bg-paper text-ink">
      <div className="mx-auto max-w-5xl px-[var(--layout-gutter)] py-10">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm text-muted">Internal component preview</p>
            <h1 className="mt-2 text-4xl leading-tight sm:text-5xl">PropIT design system</h1>
          </div>
          <label className="grid gap-1 text-sm font-semibold">
            Appearance
            <select value={theme} onChange={event => setTheme(event.target.value === "dark" ? "dark" : "light")}
              className="min-h-11 rounded-md border border-line-strong bg-raised px-3 text-ink">
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-lg border border-line bg-raised p-5">
            <h2 className="mb-3 text-lg">Typography and status</h2>
            <p className="display text-3xl">Find where your life fits.</p>
            <p className="tnum mt-2 text-lg">₹1,52,00,000</p>
            <ul className="mt-4 flex flex-wrap gap-2" aria-label="Status examples">
              <li><StatusBadge tone="success">Approved</StatusBadge></li>
              <li><StatusBadge tone="warning">Awaiting review</StatusBadge></li>
              <li><StatusBadge tone="danger">Import failed</StatusBadge></li>
              <li><StatusBadge tone="info">Draft ready</StatusBadge></li>
            </ul>
          </section>

          <section className="rounded-lg border border-line bg-raised p-5">
            <h2 className="mb-3 text-lg">Controls and dialog</h2>
            <div className="grid gap-3">
              <label className="grid gap-1 text-sm font-semibold">
                Property search
                <input type="search" value={query} onChange={event => setQuery(event.target.value)}
                  className="min-h-11 min-w-0 rounded-md border border-line-strong bg-paper px-3 text-ink" placeholder="Try a locality name" />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" size="lg" onClick={() => dialogRef.current?.showModal()}>Open dialog</Button>
                <IconButton aria-label="Review your search" disabled={!query.trim()} onClick={() => dialogRef.current?.showModal()}>
                  <Search size={16} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
          </section>

          <section className="rounded-lg border border-line bg-raised p-5">
            <h2 className="mb-3 text-lg">Loading state</h2>
            <div aria-label="Property card loading placeholder"><PropertyCardSkeleton /></div>
          </section>

          <section className="grid content-start gap-3 rounded-lg border border-line bg-raised p-5">
            <h2 className="text-lg">Empty and error states</h2>
            <Feedback title="No homes match this search" description="Try a wider area or another configuration." />
            <Feedback title="Search results unavailable" description="The preview shows how a connection error appears." tone="error" />
          </section>
        </div>
        <dialog ref={dialogRef} aria-labelledby={headingId}
          className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-line bg-raised p-5 text-ink shadow-e3 backdrop:bg-black/50">
          <div className="flex items-center justify-between gap-3">
            <h2 id={headingId} className="text-lg">Search preview</h2>
            <IconButton variant="quiet" aria-label="Close search preview" onClick={closeToggle}><X size={18} aria-hidden="true" /></IconButton>
          </div>
          <p className="mt-2 break-words text-muted">{query.trim() || "Enter a locality to preview the search field."}</p>
        </dialog>
      </div>
    </main>
  );
}
