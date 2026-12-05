import Link from "next/link";

export default function ProjectUnavailable() {
  return <main className="mx-auto max-w-xl space-y-4 px-5 py-20">
    <h1 className="text-3xl font-semibold">Project unavailable</h1>
    <p className="text-muted">This project is no longer in the public catalogue or the link is out of date.</p>
    <Link href="/projects" className="inline-flex min-h-11 items-center font-semibold text-accent underline">Browse projects</Link>
  </main>;
}
