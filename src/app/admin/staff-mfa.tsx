"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { browserDatabase } from "@/lib/supabase/browser";
import styles from "./workspace.module.css";

type Factor = { id: string; setupKey?: string };

export function StaffMfa({ purpose = "access staff tools" }: { purpose?: string } = {}) {
  const router = useRouter();
  const [factor, setFactor] = useState<Factor>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function start() {
    const client = browserDatabase();
    if (pending) return;
    if (!client) {
      setMessage("Sign-in is unavailable in this environment.");
      return;
    }
    setPending(true);
    setMessage("");
    try {
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) throw error;
      const existing = data.totp.find((item: { status: string }) => item.status === "verified");
      if (existing) {
        setFactor({ id: existing.id });
      } else {
        const { data: enrollment, error: enrollmentError } = await client.auth.mfa.enroll({ factorType: "totp" });
        if (enrollmentError) throw enrollmentError;
        setFactor({ id: enrollment.id, setupKey: enrollment.totp.secret });
      }
    } catch {
      setMessage("Could not prepare the authenticator check. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserDatabase();
    if (!client || !factor || pending) return;
    const code = new FormData(event.currentTarget).get("code");
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) return;
    setPending(true);
    setMessage("");
    try {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
      if (error) throw error;
      setFactor({ id: factor.id });
      setMessage("Authenticator verified.");
      router.refresh();
    } catch {
      setMessage("Could not verify that code. Try a fresh code from your authenticator.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p>Use a code from your authenticator app to {purpose}.</p>
      {factor ? (
        <form onSubmit={verify} className={styles.form}>
          {factor.setupKey && <p>Add a time-based entry called PropIT in your authenticator and enter this setup key there: <code className={styles.setupKey}>{factor.setupKey}</code></p>}
          <label>
            Six-digit code
            <input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required />
          </label>
          <button className={styles.primary} disabled={pending}>{pending ? "Verifying…" : "Verify code"}</button>
        </form>
      ) : (
        <button className={styles.primary} type="button" disabled={pending} onClick={() => void start()}>{pending ? "Preparing…" : "Continue with authenticator"}</button>
      )}
      <p role="status">{message}</p>
    </>
  );
}
