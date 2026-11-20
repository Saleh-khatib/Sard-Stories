import sharp from "sharp";
import { distanceToZero, invert } from "./maskops";
import type { MaskingSettings } from "../settings/schema";

export type LocalHead = {
  box: [number, number, number, number]; // pixels of the page image
  score: number;
  mask: Uint8Array; // 1 = head (grown by headGrowPct of the mask height), width*height
};

export type LocalHeads = { width: number; height: number; heads: LocalHead[] };

type Raw = { width: number; height: number; heads: { box: number[]; score: number; maskPng: string | null }[] };

/** Ask the local sidecar for every head on a page. Thresholds and growth come from Settings. */
export async function findHeads(settings: MaskingSettings, png: Buffer, fetchImpl: typeof fetch = fetch): Promise<LocalHeads> {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array(png)], { type: "image/png" }), "page.png");
  form.set("score_min", String(settings.headScoreMin));
  form.set("nms_iou", String(settings.headNmsIou));
  form.set("min_width_pct", String(settings.headMinWidthPct));
  form.set("face_point_y", String(settings.headFacePointY));
  form.set("contain_max", String(settings.headContainMax));
  form.set("pad_scales", settings.headPadScale > 1 ? `1,${settings.headPadScale}` : "1");
  const res = await fetchImpl(`${settings.sidecarUrl}/heads`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Sidecar /heads failed: ${res.status}`);
  const raw = (await res.json()) as Raw;
  const { width, height } = raw;
  const heads: LocalHead[] = [];
  for (const h of raw.heads) {
    if (!h.maskPng) continue;
    const grey = await sharp(Buffer.from(h.maskPng, "base64")).greyscale().raw().toBuffer();
    const bin = new Uint8Array(width * height);
    let minY = height, maxY = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((grey[y * width + x] as number) > 127) { bin[y * width + x] = 1; minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    if (maxY < minY) continue; // empty mask
    const grow = ((maxY - minY) * settings.headGrowPct) / 100;
    const d = distanceToZero(invert(bin), width, height);
    for (let k = 0; k < bin.length; k++) if (!bin[k] && (d[k] as number) <= grow) bin[k] = 1;
    heads.push({ box: h.box as LocalHead["box"], score: h.score, mask: bin });
  }
  return { width, height, heads };
}

/** How many heads are in a photo (boxes only, no masks: quick). For the order form's photo check. */
export async function countHeads(settings: MaskingSettings, image: Buffer, fetchImpl: typeof fetch = fetch): Promise<number> {
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array(image)]), "photo");
  form.set("score_min", String(settings.headScoreMin));
  form.set("nms_iou", String(settings.headNmsIou));
  form.set("min_width_pct", String(settings.headMinWidthPct));
  form.set("contain_max", String(settings.headContainMax));
  form.set("with_masks", "false");
  const res = await fetchImpl(`${settings.sidecarUrl}/heads`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Sidecar /heads failed: ${res.status}`);
  return ((await res.json()) as Raw).heads.length;
}

/** One identity embedding per box (DINOv2 on the sidecar). Masks (page sized, 1 = head) white out the background before embedding. */
export async function embedHeads(settings: MaskingSettings, png: Buffer, boxes: number[][], masks?: { data: Uint8Array; width: number; height: number }[], fetchImpl: typeof fetch = fetch): Promise<number[][]> {
  if (!boxes.length) return [];
  const form = new FormData();
  form.set("image", new Blob([new Uint8Array(png)], { type: "image/png" }), "page.png");
  form.set("boxes", JSON.stringify(boxes));
  if (masks) {
    // One file part per mask, in box order. (A single text field of base64 masks hits the sidecar's 1 MB field cap on 4K pages.)
    const pngs = await Promise.all(masks.map((m) => {
      const raw = Buffer.alloc(m.data.length);
      for (let k = 0; k < raw.length; k++) if (m.data[k]) raw[k] = 255;
      return sharp(raw, { raw: { width: m.width, height: m.height, channels: 1 } }).png({ compressionLevel: 1 }).toBuffer();
    }));
    for (const [i, png] of pngs.entries()) form.append("mask", new Blob([new Uint8Array(png)], { type: "image/png" }), `mask-${i}.png`);
  }
  const res = await fetchImpl(`${settings.sidecarUrl}/embed`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Sidecar /embed failed: ${res.status}`);
  return ((await res.json()) as { embeddings: number[][] }).embeddings;
}

/** Learn a projection from tagged heads (several heads per character needed). Returns null when there is nothing to learn from. */
export async function fitProjection(settings: MaskingSettings, embeddings: number[][], labels: string[], fetchImpl: typeof fetch = fetch): Promise<number[][] | null> {
  const res = await fetchImpl(`${settings.sidecarUrl}/fit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ embeddings, labels, dim: settings.castProjectionDim, epochs: settings.castFitEpochs }),
  });
  if (!res.ok) throw new Error(`Sidecar /fit failed: ${res.status}`);
  return ((await res.json()) as { projection: number[][] | null }).projection;
}
