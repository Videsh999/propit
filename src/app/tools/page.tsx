import Link from "next/link";
import type { Metadata } from "next";
import { scenarios } from "@/lib/finance/scenarios";

export const metadata: Metadata = { title: "Property financial tools", alternates: { canonical: "/tools" } };

export default function ToolsPage() {
  const tools = [["emi", "Home loan EMI calculator", "See monthly repayments, interest and the full payment schedule."],
    ["buy-vs-rent", scenarios["buy-vs-rent"].title, "Compare buyer equity with a renter’s investment portfolio."],
    ["affordability", scenarios.affordability.title, "Estimate a property budget from income, expenses and savings."],
    ["ownership-cost", scenarios["ownership-cost"].title, "Add known charges and estimates to the purchase price."],
    ["rental-yield", scenarios["rental-yield"].title, "Estimate rental income and yields after vacancy and expenses."]];
  return (
    <main className="mx-auto max-w-5xl px-[var(--layout-gutter)] py-10">
      <h1 className="display mb-7 text-4xl sm:text-6xl">Property financial tools</h1>
      <Link href="/intelligence/decision-lab" className="mb-5 inline-flex min-h-11 items-center font-semibold text-accent hover:underline">Stress-test a home loan in Decision Lab</Link>
      <ul className="grid gap-4 sm:grid-cols-3">{tools.map(([slug, title, description]) => <li key={slug}>
        <Link href={`/tools/${slug}`} className="block h-full rounded-lg border border-line bg-raised p-5 hover:border-line-strong">
          <h2 className="text-lg text-accent">{title}</h2><p className="mt-2 text-sm text-muted">{description}</p>
        </Link>
      </li>)}</ul>
    </main>
  );
}
