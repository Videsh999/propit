import Link from "next/link";
import type { Metadata } from "next";
import { ScenarioForm } from "@/app/tools/[tool]/scenario-form";

export const metadata: Metadata = {
  title: "Decision Lab · Home loan scenarios",
  description: "Compare what happens to monthly ownership expenses if the interest rate or other costs change.",
  alternates: { canonical: "/intelligence/decision-lab" },
};

export default function DecisionLabPage() {
  return (
    <main className="mx-auto max-w-5xl px-[var(--layout-gutter)] py-10">
      <Link href="/tools" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">Financial tools</Link>
      <h1 className="display mt-3 text-4xl sm:text-6xl">Decision Lab</h1>
      <p className="mb-7 mt-3 max-w-prose text-muted">Compare how a change in interest rates or monthly costs would affect the same home loan. Your assumptions stay in this page.</p>
      <ScenarioForm tool="decision-lab" />
    </main>
  );
}
