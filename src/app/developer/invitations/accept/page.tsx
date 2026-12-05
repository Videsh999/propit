import { notFound } from "next/navigation";
import { isDemoDeployment } from "@/lib/deployment";
import { Invitation } from "./invitation";

export const metadata = { title: "Team invitation", robots: { index: false, follow: false } };

export default function AcceptInvitationPage() {
  if (isDemoDeployment()) notFound();
  return <main className="mx-auto max-w-xl space-y-5 px-5 py-12">
    <h1 className="text-3xl font-semibold">Team invitation</h1>
    <Invitation />
  </main>;
}
