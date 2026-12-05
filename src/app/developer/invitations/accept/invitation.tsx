"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { respondToInvitation, type InviteResult } from "../../team/actions";

const storageKey = "propit.pending-team-invitation";
const messages: Record<string, string> = {
  unavailable: "This invitation is unavailable. Ask the organization for a new link.",
  account_mismatch: "Sign in with the verified email address the invitation was sent to.",
  expired: "This invitation has expired.",
  revoked: "The organization revoked this invitation.",
  declined: "This invitation was declined.",
  existing_membership: "This account already has a membership record. Contact the organization owner for help.",
  rate_limited: "Too many invitation requests. Try again in ten minutes.",
};

export function Invitation() {
  const [result, setResult] = useState<InviteResult>({ status: "loading" });
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (fragment) {
      window.history.replaceState(window.history.state, "", window.location.pathname);
      if (/^[a-f0-9]{64}$/.test(fragment)) sessionStorage.setItem(storageKey, fragment);
      else sessionStorage.removeItem(storageKey);
    }
    let active = true;
    const token = sessionStorage.getItem(storageKey) ?? "";
    void respondToInvitation(token, "inspect").then(value => {
      if (active) setResult(value);
    }).catch(() => {
      if (active) setResult({ status: "unavailable" });
    });
    return () => { active = false; };
  }, []);

  function respond(operation: "accept" | "decline") {
    startTransition(async () => {
      try {
        const value = await respondToInvitation(sessionStorage.getItem(storageKey) ?? "", operation);
        if (["accepted", "declined"].includes(value.status)) sessionStorage.removeItem(storageKey);
        setResult(value);
      } catch {
        setResult({ status: "unavailable" });
      }
    });
  }

  if (result.status === "signed_out" || result.status === "account_mismatch") {
    const next = encodeURIComponent("/developer/invitations/accept");
    return <div className="space-y-3">
      <p>Use the verified email address the invitation was sent to. If verification opens in another tab, return to this one and refresh.</p>
      <div className="flex gap-4 underline"><Link href={`/login?next=${next}`}>Sign in</Link><Link href={`/signup?next=${next}`}>Create an account</Link></div>
      {result.status === "account_mismatch" && <form action="/auth/signout" method="post"><button className="underline">Sign out of this account</button></form>}
    </div>;
  }
  if (result.status === "accepted" || result.status === "already_accepted") return <div className="space-y-3">
    <p>This invitation has been accepted.</p>
    <Link className="underline" href={result.organizationId ? `/developer?organization=${result.organizationId}` : "/developer"}>Open developer workspace</Link>
  </div>;
  if (result.status !== "pending") return <p role="status">{result.status === "loading" ? "Checking invitation…" : messages[result.status] ?? messages.unavailable}</p>;

  return <section className="space-y-4 rounded-2xl border border-line p-5">
    <h2 className="text-xl font-semibold">{result.organization}</h2>
    <p>Role: {result.role?.replaceAll("_", " ")}</p>
    <p>Project access: {result.projects === null ? "All projects" : result.projects?.join(", ") || "No projects assigned"}</p>
    {result.expiresAt && <p>Valid until {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(result.expiresAt))} IST</p>}
    <div className="flex gap-3">
      <button type="button" disabled={pending} onClick={() => respond("accept")} className="min-h-11 rounded-lg bg-accent px-4 text-accent-ink">Accept invitation</button>
      <button type="button" disabled={pending} onClick={() => respond("decline")} className="min-h-11 rounded-lg border border-line px-4">Decline invitation</button>
    </div>
  </section>;
}
