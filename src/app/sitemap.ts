import { SITE_ORIGIN } from "@/lib/site-url";
import type { MetadataRoute } from "next";
import { allDevelopers, allLocalities, allProjects } from "@/lib/data/repository";
import { getStore, prepareStore } from "@/lib/data/store";

const BASE = SITE_ORIGIN;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await prepareStore();
  const now = new Date();
  const store = getStore();

  const statics: MetadataRoute.Sitemap = (
    [
      { url: BASE, changeFrequency: "daily", priority: 1 },
      { url: `${BASE}/search`, changeFrequency: "hourly", priority: 0.9 },
      { url: `${BASE}/developers`, changeFrequency: "weekly", priority: 0.7 },
      { url: `${BASE}/projects`, changeFrequency: "daily", priority: 0.8 },
      { url: `${BASE}/localities`, changeFrequency: "weekly", priority: 0.8 },
      { url: `${BASE}/sell`, changeFrequency: "monthly", priority: 0.6 },
      { url: `${BASE}/about`, changeFrequency: "monthly", priority: 0.4 },
    ] as const
  ).map((e) => ({ ...e, lastModified: now }));

  if (store.source === "sample") return statics;
  return [
    ...statics,
    ...allDevelopers().map(developer => ({ url: `${BASE}/developer/${developer.slug}`, lastModified: now, changeFrequency: "weekly" as const, priority: 0.6 })),
    ...allLocalities().map((l) => ({
      url: `${BASE}/locality/${l.slug}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...allProjects().map((p) => ({
      url: `${BASE}/project/${p.slug}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
    ...store.properties.map((p) => ({
      url: `${BASE}/property/${p.slug}`,
      lastModified: new Date(p.createdAt),
      changeFrequency: "weekly" as const,
      priority: 0.5,
    })),
  ];
}

export const dynamic = "force-dynamic";
