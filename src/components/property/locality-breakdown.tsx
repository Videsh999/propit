import { formatCount } from "@/lib/format";
import type { LocalityCount } from "@/lib/hooks/use-properties";

export function LocalityBreakdown({ localities, counts }: {
  localities: { slug: string; name: string }[];
  counts: LocalityCount[];
}) {
  if (localities.length < 2) return null;

  const bySlug = new Map(counts.map(({ slug, count }) => [slug, count]));
  return (
    <ul aria-label="Matches by locality" className="scroll-quiet grid max-h-36 grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-2 overflow-y-auto">
      {localities.map(({ slug, name }) => {
        const count = bySlug.get(slug) ?? 0;
        return (
          <li key={slug} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-xs">
            <span className="min-w-0 break-words font-medium text-ink">{name}</span>
            <span className="tnum shrink-0 text-muted">{formatCount(count)} <span className="sr-only">matches</span></span>
          </li>
        );
      })}
    </ul>
  );
}
