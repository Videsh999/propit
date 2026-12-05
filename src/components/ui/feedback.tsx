import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Feedback({ title, description, action, tone = "neutral" }: {
  title: string;
  description?: string;
  action?: ReactNode;
  tone?: "neutral" | "error";
}) {
  return (
    <div className={cn("grid justify-items-start gap-2 rounded-lg border border-line p-5", tone === "error" ? "bg-[var(--danger-wash)] text-[var(--danger-ink)]" : "bg-raised text-ink")}>
      <div role="status">
        <p className="font-semibold">{title}</p>
        {description && <p className="text-sm">{description}</p>}
      </div>
      {action}
    </div>
  );
}
