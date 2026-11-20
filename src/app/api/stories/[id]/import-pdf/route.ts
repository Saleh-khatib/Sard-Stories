import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { stories, storyPages, storyTexts } from "@/db/schema";
import { listFonts } from "@/server/fonts";
import { startJob } from "@/server/jobs";
import { ValidationError } from "@/server/scenes";
import { storyCtx, storyError, touchStory } from "@/server/story-http";
import { appendEvent } from "@/stories/events";
import { importPdf, type PdfImportOptions } from "@/stories/import-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const MAX_FILE = 1024 * 1024 * 1024;

/**
 * Import a designer's PDF into the story. The body is the PDF itself (application/pdf).
 * ?art=pdf takes the pictures from the PDF (the story has none yet); ?art=keep keeps the story's pictures and
 * imports the text onto them page for page. &replace=1 replaces the story's texts. Answers at once with a job to
 * poll at /api/jobs/<id>; its result is the import report.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const q = new URL(req.url).searchParams;
    const opts: PdfImportOptions = { art: q.get("art") === "keep" ? "keep" : "pdf", replaceTexts: q.get("replace") === "1" };
    const ctx = await storyCtx();
    const [story] = await ctx.db.select().from(stories).where(eq(stories.id, id)).limit(1);
    if (!story) throw new ValidationError("Story not found", 404);
    // What can be refused before reading the file.
    const pictures = await ctx.db.select({ id: storyPages.id }).from(storyPages).where(eq(storyPages.storyId, id));
    const texts = await ctx.db.select({ id: storyTexts.id }).from(storyTexts).where(eq(storyTexts.storyId, id));
    if (opts.art === "pdf" && pictures.length) throw new ValidationError(`This story has ${pictures.length} pictures already. Keep them and import only the PDF's text, or delete them first.`, 409);
    if (opts.art === "keep" && !pictures.length) throw new ValidationError("This story has no pictures to keep. Take the pictures from the PDF.", 409);
    if (texts.length && !opts.replaceTexts) throw new ValidationError(`This story has ${texts.length} texts already. Choose to replace them to import the PDF's text.`, 409);

    const data = new Uint8Array(await req.arrayBuffer());
    if (!data.length) throw new ValidationError("Choose a PDF file to import.", 400);
    if (data.length > MAX_FILE) throw new ValidationError("The PDF is larger than 1 GB.", 400);
    if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") throw new ValidationError("This file is not a PDF.", 400);
    await touchStory(id);
    const fonts = await listFonts();
    const job = startJob("import", id, async (progress) => {
      const report = await importPdf(ctx, id, data, opts, fonts, progress);
      await appendEvent(ctx.db, { storyId: id, storyName: story.name, action: "step_saved", summary: `Imported a designer's PDF: ${report.sheets} pages, ${report.texts} texts`, data: { step: "import-pdf", art: opts.art } });
      return report;
    });
    return NextResponse.json({ job }, { status: 202 });
  } catch (e) {
    return storyError(e);
  }
}
