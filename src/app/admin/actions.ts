"use server";

import { revalidatePath } from "next/cache";
import { reviewSchema } from "@/lib/operations/schema";
import { reviewListing } from "@/lib/operations/server";

export type ReviewState = { message: string; saved?: boolean };

export async function submitReview(_previous: ReviewState, data: FormData): Promise<ReviewState> {
  const parsed = reviewSchema.safeParse({
    id: data.get("id"),
    decision: data.get("decision"),
    reason: data.get("reason"),
  });
  if (!parsed.success) return { message: "Choose a decision and its matching reason." };

  try {
    const result = await reviewListing(parsed.data);
    switch (result) {
      case "forbidden": return { message: "Verify your staff access before reviewing this submission." };
      case "outdated": return { message: "This submission changed. Reload the queue for its current status." };
      case "unavailable": return { message: "Could not confirm the decision. Reload the queue before retrying." };
      case "saved":
        revalidatePath("/admin");
        return { message: "Decision recorded.", saved: true };
    }
  } catch {
    return { message: "Could not confirm the decision. Reload the queue before retrying." };
  }
}
