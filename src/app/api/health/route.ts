import { isDemoDeployment, isProductionDeployment, requiresHostedProtection } from "@/lib/deployment";
import { checkProduction, checkPublicDemo } from "@/lib/production-check";

export const dynamic = "force-dynamic";
let cached: { ready: boolean; until: number } | null = null;
let pending: Promise<boolean> | null = null;
export async function GET() {
  const production = isProductionDeployment();
  const demo = isDemoDeployment();
  if (demo && !requiresHostedProtection()) return Response.json({ status: "demo", productionReady: false, demoReady: true }, { headers: { "Cache-Control": "no-store" } });
  if (!production && !demo) return Response.json({ status: "preview", productionReady: false }, { headers: { "Cache-Control": "no-store" } });
  if (!cached || cached.until < Date.now()) {
    pending ??= (demo ? checkPublicDemo() : checkProduction()).then(failures => failures.length === 0).catch(() => false).finally(() => { pending = null; });
    const ready = await pending;
    cached = { ready, until: Date.now() + 30_000 };
  }
  return Response.json({ status: cached.ready ? (demo ? "demo" : "ready") : "unavailable", productionReady: production && cached.ready, ...(demo ? { demoReady: cached.ready } : {}) }, { status: cached.ready ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
