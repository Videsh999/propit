import { processMediaUpload } from "@/lib/media/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return processMediaUpload(request,true);
}
