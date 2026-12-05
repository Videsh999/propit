import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { scenarios, type Scenario } from "@/lib/finance/scenarios";
import { ScenarioForm } from "./scenario-form";

function isScenario(tool: string): tool is Scenario {
  return tool !== "decision-lab" && Object.hasOwn(scenarios, tool);
}

export async function generateMetadata({ params }: { params: Promise<{ tool: string }> }): Promise<Metadata> {
  const { tool } = await params;
  if (!isScenario(tool)) notFound();
  return { title: scenarios[tool].title, alternates: { canonical: `/tools/${tool}` } };
}

export default async function ScenarioPage({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  if (!isScenario(tool)) notFound();
  return (
    <main className="mx-auto max-w-5xl px-[var(--layout-gutter)] py-10">
      <Link href="/tools" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">All financial tools</Link>
      <h1 className="display mt-3 text-4xl sm:text-6xl">{scenarios[tool].title}</h1>
      <p className="mb-7 mt-3 max-w-prose text-muted">Use your own assumptions. Inputs stay on this page.</p>
      <ScenarioForm key={tool} tool={tool} />
    </main>
  );
}
