"use client";

import { useId, useRef, useState } from "react";
import { MapPin, Plus, X } from "lucide-react";
import styles from "./locality-filter.module.css";

export interface LocalityOption { slug: string; name: string }

const MAX_SELECTION = 40;
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function LocalityFilter({ items, value, onChange }: {
  items: LocalityOption[];
  value: string[];
  onChange: (slugs: string[]) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const term = normalize(query);
  const matches = items.filter(({ name, slug }) => normalize(name).includes(term) || normalize(slug).includes(term));
  const selected = items.filter(({ slug }) => value.includes(slug));
  const full = value.length >= MAX_SELECTION;

  function toggle(slug: string) {
    if (value.includes(slug)) onChange(value.filter(item => item !== slug));
    else if (!full) onChange([...value, slug]);
  }

  return (
    <div className={styles.picker}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setQuery(""); }
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          input.current?.focus();
          setOpen(false);
          setQuery("");
        }
      }}>
      <label className={styles.field}>
        <MapPin size={16} aria-hidden="true" />
        <input ref={input} type="text" autoComplete="off" aria-label="Add locality" placeholder="Add locality"
          aria-controls={open && items.length ? id : undefined} value={query} disabled={!items.length}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={event => { setOpen(true); setQuery(event.target.value); }}
          onKeyDown={event => {
            if (event.key !== "Enter" || !query.trim() || !matches[0]) return;
            event.preventDefault();
            toggle(matches[0].slug);
            setQuery("");
          }}
        />
        <Plus size={15} aria-hidden="true" />
      </label>
      {selected.length > 0 && (
        <div className={styles.selected} aria-label="Selected localities">
          {selected.map(({ slug, name }) => (
            <button key={slug} type="button" onClick={() => toggle(slug)} aria-label={`Remove ${name}`}>
              {name}<X size={13} aria-hidden="true" />
            </button>
          ))}
          {selected.length > 1 && <button type="button" className={styles.clear} onClick={() => onChange([])}>Clear all</button>}
        </div>
      )}
      {open && items.length > 0 && (
        <div className={styles.panel} id={id} role="group" aria-label="Locality options">
          {matches.length ? matches.map(({ slug, name }) => (
            <label key={slug} className={styles.option}>
              <input type="checkbox" checked={value.includes(slug)} disabled={full && !value.includes(slug)}
                onChange={() => {
                  toggle(slug);
                  if (query) { setQuery(""); input.current?.focus(); }
                }} />
              <span>{name}</span>
            </label>
          )) : <p className={styles.empty} role="status">No matching localities.</p>}
        </div>
      )}
    </div>
  );
}
