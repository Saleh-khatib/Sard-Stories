import type { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
import type { M1Settings } from "../settings/schema";
import { fillTemplate, generateJson, imagePart } from "./genai";

export interface Outline {
  /** Normalised 0..1 coordinates, in scene space. */
  points: { x: number; y: number }[];
  containsClick: boolean;
  costUsd: number;
}

function insidePolygon(p: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as { x: number; y: number }, b = poly[j] as { x: number; y: number };
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The click is drawn on the image as a red crosshair and also given as coordinates, so the model knows which character is meant. */
export async function suggestOutline(client: GoogleGenAI, settings: M1Settings, scene: Buffer, click: { x: number; y: number }): Promise<Outline> {
  const meta = await sharp(scene).metadata();
  const W = meta.width ?? 0, H = meta.height ?? 0;
  if (!W || !H) throw new Error("Could not read the scene size");
  const cx = Math.max(0, Math.min(W, click.x)), cy = Math.max(0, Math.min(H, click.y));
  const r = Math.max(8, Math.round(Math.max(W, H) * 0.012));
  const marker = Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="#ff0000" stroke-width="${Math.max(2, Math.round(r / 4))}"><circle cx="${cx}" cy="${cy}" r="${r}"/><path d="M${cx - r * 1.8} ${cy}H${cx + r * 1.8}M${cx} ${cy - r * 1.8}V${cy + r * 1.8}"/></g></svg>`,
  );
  const marked = await sharp(scene).removeAlpha().composite([{ input: marker }]).png().toBuffer();
  const prompt = fillTemplate(settings.prompts.maskSuggestCharacter, { x: String(Math.round((cx / W) * 1000)), y: String(Math.round((cy / H) * 1000)) });
  const r2 = await generateJson<{ points: { x: number; y: number }[] }>(client, settings, {
    model: settings.models.maskSuggest,
    parts: [imagePart(marked), { text: prompt }],
    schema: { type: "object", properties: { points: { type: "array", items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] } } }, required: ["points"] },
  });
  const points = (r2.value.points ?? []).map((p) => ({ x: Math.max(0, Math.min(1, p.x / 1000)), y: Math.max(0, Math.min(1, p.y / 1000)) }));
  if (points.length < 3) throw new Error("The model did not return a usable outline. Try clicking again.");
  return { points, containsClick: insidePolygon({ x: cx / W, y: cy / H }, points), costUsd: r2.costUsd };
}
