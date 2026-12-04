import Link from "next/link";

export function DemoUnavailable({ title, description }: { title: string; description: string }) {
  return <section className="mx-auto my-10 w-full max-w-xl rounded-3xl border border-line bg-raised p-6 sm:p-8">
    <p className="eyebrow">PropIT demo</p>
    <h1 className="display mt-3 text-3xl leading-tight">{title}</h1>
    <p className="mt-4 text-sm leading-relaxed text-muted">{description}</p>
    <Link href="/" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink">Explore sample homes</Link>
  </section>;
}
