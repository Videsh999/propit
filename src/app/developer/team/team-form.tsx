"use client";

import { useActionState, useState, type ReactNode } from "react";
import { changeTeam } from "./actions";

export function TeamForm({ children, label }: { children: ReactNode; label: string }) {
  const [state, action, pending] = useActionState(changeTeam, { message: "" });
  const [linkState, setLinkState] = useState<{ token: string; copied: boolean; url: string }>();
  const shown = linkState?.token === state.token ? linkState : undefined;
  return <form action={action} className="grid gap-3">
    {children}
    <button disabled={pending} className="min-h-11 justify-self-start rounded-lg border border-line px-4 font-medium">
      {pending ? "Saving…" : label}
    </button>
    {state.message && <p role="status">{state.message}</p>}
    {state.token && <button type="button" className="justify-self-start underline" onClick={async () => {
      const token = state.token;
      if (!token) return;
      const link = new URL("/developer/invitations/accept", window.location.origin);
      link.hash = token;
      try {
        await navigator.clipboard.writeText(link.href);
        setLinkState({ token, copied: true, url: "" });
      } catch {
        setLinkState({ token, copied: false, url: link.href });
      }
    }}>{shown?.copied ? "Invitation link copied" : "Copy private invitation link"}</button>}
    {shown?.url && <input readOnly aria-label="Private invitation link" value={shown.url} onFocus={event => event.currentTarget.select()} />}
  </form>;
}
