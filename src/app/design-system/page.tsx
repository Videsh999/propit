import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDemoDeployment, isProductionDeployment } from "@/lib/deployment";
import { ComponentPreview } from "./preview";

export const metadata: Metadata = {
  title: "Design system preview",
  robots: { index: false, follow: false },
};

export default function DesignSystemPage() {
  if (isDemoDeployment() || isProductionDeployment()) notFound();
  return <ComponentPreview />;
}
