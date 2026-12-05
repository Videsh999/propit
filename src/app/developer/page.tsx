import { z } from "zod";
import { DeveloperPortal, portalMetadata } from "./portal";

export const metadata = portalMetadata;

export default async function DeveloperPortalPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const organization = z.uuid().safeParse(params.organization).data ?? null;
  return <DeveloperPortal organization={organization} />;
}
