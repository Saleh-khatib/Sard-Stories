// Paint a shirt number onto an order page, Photoshop style (no model): a vector glyph, transformed to sit on the back,
// coloured, lit by the scene (large-scale light) and creased by the shirt's own folds (max-channel detail, which
// ignores the colour of the stripes), then blended through the glyph's own alpha. Pixels where the glyph alpha is 0
// are copied from the original byte for byte.
// Usage: tsx scripts/tmp-paint-number.ts <page.png> <out.png> <specJson>
//   spec: {"text":"9","font":"/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf","color":[237,187,0],
//          "panels":[{"cx":1409,"cy":1549,"h":267,"rot":0,"skewX":0,"scaleX":1,"light":1}]}
import { readFileSync } from "node:fs";
import sharp from "sharp";
import * as fontkit from "fontkit";

type Panel = { cx: number; cy: number; h: number; rot?: number; skewX?: number; scaleX?: number; light?: number; foldStrength?: number };
type Spec = { text: string; font: string; color: [number, number, number]; panels: Panel[]; soft?: number; refV?: number; tint?: [number, number, number] };

export async function paintNumber(page: Buffer, spec: Spec): Promise<{ image: Buffer; alphaPng: Buffer; changed: number; outsideIdentical: boolean }> {
  const font = fontkit.create(readFileSync(spec.font)) as unknown as fontkit.Font;
  const run = font.layout(spec.text);
  // one SVG path for the whole text, in font units, y flipped
  let x = 0, d = "";
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [i, g] of run.glyphs.entries()) {
    const p = g.path.translate(x, 0);
    d += p.toSVG();
    const b = p.bbox; minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX); minY = Math.min(minY, b.minY); maxY = Math.max(maxY, b.maxY);
    x += run.positions[i]!.xAdvance;
  }
  const { data, info } = await sharp(page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const out = Buffer.from(data);
  const alphaAll = new Uint8Array(W * H);
  for (const pnl of spec.panels) {
    const s = pnl.h / (maxY - minY);
    const gw = (maxX - minX) * s, gh = pnl.h;
    const R = Math.ceil(Math.hypot(gw, gh) * 0.8 + 8); // half-size of the working square
    const L = Math.round(pnl.cx - R), T = Math.round(pnl.cy - R), S = 2 * R;
    const tf = `translate(${R} ${R}) rotate(${pnl.rot ?? 0}) skewX(${pnl.skewX ?? 0}) scale(${(pnl.scaleX ?? 1) * s} ${-s}) translate(${-(minX + maxX) / 2} ${-(minY + maxY) / 2})`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}"><path d="${d}" transform="${tf}" fill="#fff"/></svg>`;
    let a = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).raw().toBuffer();
    if (spec.soft) a = await sharp(a, { raw: { width: S, height: S, channels: 1 } }).blur(spec.soft).extractChannel(0).raw().toBuffer();
    // region of the page under the working square (clamped)
    const region = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).extract({ left: L, top: T, width: S, height: S }).raw().toBuffer();
    const V = Buffer.alloc(S * S);
    for (let k = 0; k < S * S; k++) V[k] = Math.max(region[k * 3]!, region[k * 3 + 1]!, region[k * 3 + 2]!);
    const big = await sharp(V, { raw: { width: S, height: S, channels: 1 } }).blur(Math.max(1, pnl.h * 0.35)).extractChannel(0).raw().toBuffer();
    const small = await sharp(V, { raw: { width: S, height: S, channels: 1 } }).blur(Math.max(1, pnl.h * 0.06)).extractChannel(0).raw().toBuffer();
    // reference brightness: the brightest large-scale light under the glyph
    // the gold is lit like the shirt: refV is how bright the shirt cloth would be under full light
    const ref = spec.refV ?? 1;
    let refLocal = 1;
    for (let k = 0; k < S * S; k++) if (a[k]! > 128) refLocal = Math.max(refLocal, big[k]!);
    const refUse = spec.refV ? ref : refLocal;
    const fs = pnl.foldStrength ?? 0.6;
    for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
      const k = yy * S + xx, al = a[k]! / 255;
      if (al <= 0) continue;
      const px = L + xx, py = T + yy;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const light = Math.min(1.15, big[k]! / refUse) * (pnl.light ?? 1);
      const fold = Math.min(1.25, Math.max(0.55, 1 + fs * (small[k]! / Math.max(1, big[k]!) - 1)));
      const f = light * fold;
      const i = (py * W + px) * 3;
      for (let c = 0; c < 3; c++) {
        const col = Math.min(255, spec.color[c]! * (spec.tint?.[c] ?? 1) * f);
        out[i + c] = Math.round(data[i + c]! * (1 - al) + col * al);
      }
      alphaAll[py * W + px] = Math.max(alphaAll[py * W + px]!, a[k]!);
    }
  }
  let changed = 0, outsideIdentical = true;
  for (let p = 0; p < W * H; p++) {
    const diff = out[p * 3] !== data[p * 3] || out[p * 3 + 1] !== data[p * 3 + 1] || out[p * 3 + 2] !== data[p * 3 + 2];
    if (diff) changed++;
    if (diff && !alphaAll[p]) outsideIdentical = false;
  }
  const image = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  const alphaPng = await sharp(Buffer.from(alphaAll), { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  return { image, alphaPng, changed, outsideIdentical };
}

if (process.argv[1]?.endsWith("tmp-paint-number.ts")) {
  const [pagePath, outPath, specJson] = process.argv.slice(2) as [string, string, string];
  const spec = JSON.parse(specJson.startsWith("{") ? specJson : readFileSync(specJson, "utf8")) as Spec;
  const r = await paintNumber(readFileSync(pagePath), spec);
  await sharp(r.image).toFile(outPath);
  await sharp(r.alphaPng).toFile(outPath.replace(/\.png$/, "-alpha.png"));
  console.log(JSON.stringify({ out: outPath, changed: r.changed, outsideIdentical: r.outsideIdentical }));
}
