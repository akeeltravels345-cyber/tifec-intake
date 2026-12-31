import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// "Scheduling insights" was merged into the single Insights page at
// /schedule/stats (the funnel and client sources show there for the owner and
// admin). Old links and bookmarks land on the combined page, same month.
export default async function ReportsRedirect({ searchParams }: { searchParams: Promise<{ y?: string; m?: string }> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  if (sp.y) q.set("y", sp.y);
  if (sp.m) q.set("m", sp.m);
  redirect(`/schedule/stats${q.size ? `?${q}` : ""}`);
}
