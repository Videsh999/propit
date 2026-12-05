import { getStore, prepareStore } from "@/lib/data/store";
import Link from "next/link";
import { allDevelopers, allLocalities, allProjects, featuredProjects, queryProperties } from "@/lib/data/repository";
import { formatCount, formatPrice, formatPriceSqft, projectStatusLabel } from "@/lib/format";
import { Hero } from "@/components/home/hero";
import { Img } from "@/components/ui/img";
import { DeveloperCard } from "@/components/cards/developer-card";
import styles from "@/components/home/hero.module.css";

const PRIME_LOCALITIES = ["gachibowli", "kokapet", "madhapur", "jubilee-hills", "banjara-hills", "financial-district"];

export default async function HomePage() {
  await prepareStore();
  const inventory = allLocalities();
  const bySlug = new Map(inventory.map((locality) => [locality.slug, locality]));
  const byId = new Map(inventory.map((locality) => [locality.id, locality]));
  const localities = inventory.map(({ slug, name, center, boundary, avgPriceSqft }) => ({
    slug, name, center, boundary, avgPriceSqft,
  }));
  const { total, items, points, contextPoints, localityCounts } = queryProperties({ limit: 6 });
  const catalogueProjects = allProjects();
  const developers = allDevelopers();
  const developerNames = new Map(developers.map(developer => [developer.id, developer.name]));
  const projectsPerDeveloper = new Map<string, number>();
  for (const project of catalogueProjects) {
    projectsPerDeveloper.set(project.developerId, (projectsPerDeveloper.get(project.developerId) ?? 0) + 1);
  }
  const mapProjects = catalogueProjects.map(({ id, slug, name, localityId, location, priceMin, developerId }) => ({
    id, slug, name, localityId, lat: location.lat, lng: location.lng, priceMin,
    developerName: developerNames.get(developerId),
  }));

  const prime = (
    <section key="prime-localities" className={styles.catalogue} aria-labelledby="prime-title">
      <div className={styles.sectionHeader}>
        <div><p className={styles.sectionEyebrow}>A city of possibilities</p><h2 id="prime-title">Prime localities.</h2></div>
        <Link className={styles.textLink} href="/localities">Explore localities</Link>
      </div>
      <ul className={styles.localityRail}>
        {PRIME_LOCALITIES.map((slug) => {
          const locality = bySlug.get(slug);
          if (!locality) return null;
          return (
            <li key={slug}>
              <Link className={styles.localityCard} href={`/search?type=buy&locality=${slug}`}>
                <Img src={locality.heroImage} alt="" className={styles.tileImage} sizes="(max-width: 640px) 70vw, 250px" />
                <div className={styles.localityInfo}>
                  <h3>{locality.name}</h3>
                  <p>{formatPriceSqft(locality.avgPriceSqft)} <span>· {formatCount(locality.inventoryCount)} listings</span></p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const projects = (
    <section key="projects" className={styles.catalogue} aria-labelledby="projects-title">
      <div className={styles.sectionHeader}>
        <div><p className={styles.sectionEyebrow}>The next chapter of Hyderabad</p><h2 id="projects-title">Projects in Hyderabad.</h2></div>
        <Link className={styles.textLink} href="/projects">Explore projects</Link>
      </div>
      <ul className={styles.projectRail}>
        {featuredProjects(4).map((project) => (
          <li key={project.id}>
            <Link className={styles.projectCard} href={`/project/${project.slug}`}>
              <Img src={project.heroImage} alt="" className={styles.projectImage} sizes="(max-width: 640px) 76vw, 360px" />
              <div className={styles.projectInfo}>
                <p>{byId.get(project.localityId)?.name ?? "Hyderabad"} · {projectStatusLabel(project.status)}</p>
                <h3>{project.name}</h3>
                <div><strong>{project.priceMin>0 ? `From ${formatPrice(project.priceMin)}` : "Pricing not yet provided"}</strong></div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );

  const directory = developers.length > 0 && (
    <section className={styles.catalogue} aria-labelledby="developers-title">
      <div className={styles.sectionHeader}>
        <h2 id="developers-title">Developers in Hyderabad</h2>
        <Link className={styles.textLink} href="/developers">View developer directory</Link>
      </div>
      <ul className="grid gap-4 md:grid-cols-3">
        {developers.slice(0, 3).map(developer => <li key={developer.id}>
          <DeveloperCard developer={developer} projectCount={projectsPerDeveloper.get(developer.id) ?? 0} />
        </li>)}
      </ul>
    </section>
  );

  return (
    <main>
      {getStore().properties.length === 0 && <p className="border-b border-line bg-raised px-5 py-3 text-center text-sm text-ink">
        No homes are published yet. You can still explore the Hyderabad map and use the property tools.
      </p>}
      <Hero localities={localities} mapProjects={mapProjects} initialResults={{ total, items, points, contextPoints, localityCounts }}
        prime={inventory.length > 0 ? prime : null} projects={catalogueProjects.length > 0 ? projects : null}>
        {directory}
        <section className="mt-12 grid gap-4 rounded-lg border border-line bg-raised p-6 sm:mt-16 sm:grid-cols-[1fr_auto] sm:items-center sm:p-8" aria-labelledby="evidence-heading">
          <div>
            <h2 id="evidence-heading" className="text-xl">Research before you shortlist</h2>
            <p className="mt-1 max-w-[60ch] text-sm text-muted">Compare commute fit, floor plans and project sources. Check which details are listed, estimated or backed by a source.</p>
          </div>
          <Link className={styles.textLink} href="/insights">Explore market insights</Link>
        </section>
      </Hero>
    </main>
  );
}
