export type Pt = [number, number];
export type Tool = "ai" | "brush" | "eraser" | "rect" | "pan";

/** A mask is the replay of these operations, so undo and the grow slider are just edits to the list. */
export type Op =
  | { t: "bitmap"; canvas: HTMLCanvasElement }
  | { t: "poly"; pts: Pt[]; growPct: number }
  | { t: "stroke"; erase: boolean; pts: Pt[]; size: number }
  | { t: "rect"; erase: boolean; x: number; y: number; w: number; h: number };

export const MASK_COLOR = "#ff3b30";

export function polyGrowPx(pts: Pt[], growPct: number): number {
  const ys = pts.map((p) => p[1]);
  return ((Math.max(...ys) - Math.min(...ys)) * growPct) / 100;
}

export function drawStroke(ctx: CanvasRenderingContext2D, pts: Pt[], size: number, erase: boolean): void {
  ctx.save();
  ctx.globalCompositeOperation = erase ? "destination-out" : "source-over";
  ctx.strokeStyle = MASK_COLOR;
  ctx.fillStyle = MASK_COLOR;
  ctx.lineWidth = size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const [first] = pts;
  if (!first) return ctx.restore();
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(first[0], first[1], size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(first[0], first[1]);
    for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawOp(ctx: CanvasRenderingContext2D, op: Op): void {
  if (op.t === "bitmap") {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(op.canvas, 0, 0);
    ctx.restore();
  } else if (op.t === "poly") {
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = MASK_COLOR;
    ctx.strokeStyle = MASK_COLOR;
    ctx.lineJoin = "round";
    ctx.beginPath();
    op.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    const grow = polyGrowPx(op.pts, op.growPct);
    if (grow > 0) {
      ctx.lineWidth = grow * 2;
      ctx.stroke();
    }
    ctx.restore();
  } else if (op.t === "stroke") {
    drawStroke(ctx, op.pts, op.size, op.erase);
  } else {
    ctx.save();
    ctx.globalCompositeOperation = op.erase ? "destination-out" : "source-over";
    ctx.fillStyle = MASK_COLOR;
    ctx.fillRect(op.x, op.y, op.w, op.h);
    ctx.restore();
  }
}

export function replay(canvas: HTMLCanvasElement, ops: Op[]): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const op of ops) drawOp(ctx, op);
}

/** Loads a saved black-and-white mask and turns the white area into a coloured, transparent-elsewhere layer. */
export async function tintedFromUrl(url: string, color: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  for (let i = 0; i < data.data.length; i += 4) {
    const on = (data.data[i] as number) > 127;
    data.data[i] = r; data.data[i + 1] = g; data.data[i + 2] = b; data.data[i + 3] = on ? 255 : 0;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

/** White where the mask is, black elsewhere, as a PNG the server thresholds and stores. */
export function exportMaskPng(mask: HTMLCanvasElement): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = mask.width;
  c.height = mask.height;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export the mask"))), "image/png"));
}

export function isEmpty(mask: HTMLCanvasElement): boolean {
  const ctx = mask.getContext("2d") as CanvasRenderingContext2D;
  const d = ctx.getImageData(0, 0, mask.width, mask.height).data;
  for (let i = 3; i < d.length; i += 4) if ((d[i] as number) > 127) return false;
  return true;
}

// Tinted masks are cached by URL and colour, so switching instances does not reload and re-tint every mask.
// A re-saved mask keeps its URL, so saving bumps its version: the next load bypasses the browser's image cache.
const tints = new Map<string, Promise<HTMLCanvasElement>>();
const versions = new Map<string, number>();

export function cachedTint(url: string, color: string): Promise<HTMLCanvasElement> {
  const v = versions.get(url) ?? 0;
  const key = `${url}|${v}|${color}`;
  let p = tints.get(key);
  if (!p) {
    p = tintedFromUrl(v ? `${url}${url.includes("?") ? "&" : "?"}v=${v}` : url, color);
    p.catch(() => tints.delete(key));
    tints.set(key, p);
  }
  return p;
}

/** Call after a mask was saved or deleted. */
export function forgetMask(url: string): void {
  versions.set(url, (versions.get(url) ?? 0) + 1);
  for (const k of [...tints.keys()]) if (k.startsWith(`${url}|`)) tints.delete(k);
}
