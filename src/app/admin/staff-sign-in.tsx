"use client";

import { useActionState } from "react";
import { signInStaff } from "./sign-in-action";
import styles from "./workspace.module.css";

export function StaffSignIn() {
  const [error, action, pending] = useActionState(signInStaff, "");
  return (
    <form action={action} className={styles.form}>
      <label>
        Staff email
        <input name="email" type="email" autoComplete="username" maxLength={254} required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" maxLength={1024} required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className={styles.primary} disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
