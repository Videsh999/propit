import { z } from "zod";
import { DeveloperPortal, portalMetadata } from "../portal";

export const metadata = portalMetadata;

export default async function DeveloperProjectsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const organization = z.uuid().safeParse(params.organization).data ?? null;
  const page = z.coerce.number().int().min(0).max(4000).safeParse(params.page).data ?? 0;
  return <DeveloperPortal organization={organization} page={page} portfolio />;
}
