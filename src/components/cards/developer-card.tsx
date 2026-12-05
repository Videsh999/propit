import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { Developer } from "@/types";

export function DeveloperCard({ developer, projectCount }: { developer: Developer; projectCount: number }) {
  return (
    <Link href={`/developer/${developer.slug}`} className="grid h-full content-start gap-4 rounded-lg border border-line bg-raised p-5 hover:border-line-strong hover:shadow-e1 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-md bg-accent-wash text-lg font-semibold text-accent">{developer.logoMark}</span>
        <ArrowUpRight size={16} aria-hidden="true" className="mt-1 text-accent" />
      </div>
      <div>
        <h3 className="text-lg leading-tight">{developer.name}</h3>
        <p className="tnum mt-1 text-sm text-muted">{!developer.profileOnly && `Established ${developer.establishedYear} · `}{projectCount} {projectCount === 1 ? "project" : "projects"} on PropIT</p>
      </div>
      {developer.about && <p className="line-clamp-3 text-sm leading-relaxed text-muted">{developer.about}</p>}
    </Link>
  );
}
