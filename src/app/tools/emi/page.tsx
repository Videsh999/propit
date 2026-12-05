import Link from "next/link";
import type { Metadata } from "next";
import { LoanCalculator } from "./loan-calculator";

export const metadata: Metadata = {
  title: "Home loan EMI calculator",
  description: "Estimate monthly home loan payments in rupees and see the amortization schedule.",
  alternates: { canonical: "/tools/emi" },
};

export default async function EmiPage({ searchParams }: { searchParams: Promise<{ price?: string | string[] }> }) {
  const { price } = await searchParams;
  const amount = typeof price === "string" && /^\d{1,10}$/.test(price) ? Number(price) : 0;
  const initialPrice = amount >= 1 && amount <= 1_000_000_000 ? amount : 15_000_000;

  return (
    <main className="mx-auto max-w-5xl px-[var(--layout-gutter)] py-10">
      <Link href="/tools" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline">All financial tools</Link>
      <h1 className="display mt-3 text-4xl sm:text-6xl">Home loan EMI calculator</h1>
      <p className="mb-8 mt-3 max-w-prose text-muted">Estimate your monthly payment and see how it splits between principal and interest. Your inputs stay on this page.</p>
      <LoanCalculator key={initialPrice} initialPrice={initialPrice} />
    </main>
  );
}
