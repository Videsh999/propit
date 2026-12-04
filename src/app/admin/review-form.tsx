"use client";

import { useActionState, useState } from "react";
import { submitReview } from "./actions";
import { reasonLabels } from "@/lib/operations/schema";
import styles from "./workspace.module.css";

export function ReviewForm({ id, title }: { id: string; title: string }) {
  const [decision, setDecision] = useState<"approved" | "rejected">("approved");
  const [state, action, pending] = useActionState(submitReview, { message: "" });

  return (
    <details className={styles.review}>
      <summary aria-label={`Review ${title}`}>Review submission</summary>
      <form action={action} className={styles.form}>
        <input type="hidden" name="id" value={id} />
        <label>
          Decision
          <select name="decision" value={decision} onChange={event => setDecision(event.target.value === "rejected" ? "rejected" : "approved")}>
            <option value="approved">Approve intake</option>
            <option value="rejected">Reject submission</option>
          </select>
        </label>
        <label>
          Reason
          <select name="reason" required key={decision} defaultValue="">
            <option value="" disabled>Select a reason</option>
            {Object.entries(reasonLabels)
              .filter(([code]) => (code === "intake_complete") === (decision === "approved"))
              .map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
        <p>Saving records the decision in review history. Publication is a separate step.</p>
        <button className={styles.primary} disabled={pending || state.saved}>{pending ? "Saving…" : "Record decision"}</button>
        <p role="status">{state.message}</p>
      </form>
    </details>
  );
}
