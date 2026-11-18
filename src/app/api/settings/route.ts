import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { loadSettings, saveSettings } from "@/settings/load";
import { M1SettingsSchema } from "@/settings/schema";

export const runtime = "nodejs";

/** A validation problem in words an operator reads, shown under its field. */
function plain(i: ZodError["issues"][number]): string {
  if (i.code === "too_big") return `Must be at most ${String(i.maximum)}`;
  if (i.code === "too_small") return `Must be at least ${String(i.minimum)}`;
  if (i.code === "invalid_type") return `Must be a ${i.expected === "number" ? "number" : i.expected === "string" ? "text value" : i.expected}`;
  if (i.code === "invalid_value") return `Must be one of ${i.values.map(String).join(", ")}`;
  return i.message;
}

export async function GET() {
  return NextResponse.json({ settings: await loadSettings(), defaults: M1SettingsSchema.parse({}) });
}

export async function PUT(req: Request) {
  try {
    return NextResponse.json({ settings: await saveSettings(await req.json(), undefined, "saved from Settings") });
  } catch (e) {
    if (e instanceof ZodError) {
      return NextResponse.json({ error: e.issues.map((i) => `${i.path.join(".")}: ${plain(i)}`) }, { status: 400 });
    }
    throw e;
  }
}
