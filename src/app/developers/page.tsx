import { allDevelopers, allProjects } from "@/lib/data/repository";
import { prepareStore } from "@/lib/data/store";
import { DeveloperCard } from "@/components/cards/developer-card";
import { Feedback } from "@/components/ui/feedback";

export const metadata = {
  title: "Hyderabad property developers",
  description: "Explore developer profiles and their projects in Hyderabad.",
};

export default async function DevelopersPage() {
  await prepareStore();
  const developers = allDevelopers();
  const counts = new Map<string, number>();
  for (const project of allProjects()) counts.set(project.developerId, (counts.get(project.developerId) ?? 0) + 1);

  return (
    <main className="mx-auto max-w-[var(--layout-max)] px-[var(--layout-gutter)] py-10 sm:py-14">
      <header className="mb-8 max-w-[60ch]">
        <h1 className="text-4xl leading-tight tracking-tight sm:text-5xl">Hyderabad’s developers</h1>
        <p className="mt-3 text-muted">Explore company profiles and the projects they have on PropIT.</p>
      </header>
      {developers.length ? (
        <section aria-label="Developer directory">
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {developers.map(developer => <li key={developer.id}>
              <DeveloperCard developer={developer} projectCount={counts.get(developer.id) ?? 0} />
            </li>)}
          </ul>
        </section>
      ) : <Feedback title="No developer profiles yet" description="Published developer profiles will appear here." />}
    </main>
  );
}
