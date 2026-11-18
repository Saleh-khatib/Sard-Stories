import { eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { stories } from "@/db/schema";
import { stepOrFirst } from "@/wizard/engine";
import { STORY_STEPS } from "@/wizard/story-steps";

export const dynamic = "force-dynamic";

/** Resume the wizard where the story was left. */
export default async function ResumePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [s] = await (await getDb()).select({ step: stories.draftStep }).from(stories).where(eq(stories.id, id)).limit(1);
  if (!s) notFound();
  redirect(`/stories/${id}/edit/${stepOrFirst(STORY_STEPS, {}, s.step).id}`);
}
