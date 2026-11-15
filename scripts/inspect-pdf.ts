import { readFile } from "node:fs/promises";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

const file = process.argv[2] ?? "storage/stories/world-cup.pdf";
const doc = await getDocument({ data: new Uint8Array(await readFile(file)), useSystemFonts: true, verbosity: 0 }).promise;
const meta = await doc.getMetadata().catch(() => null);
console.log(`pages: ${doc.numPages}`, meta?.info ? JSON.stringify({ title: (meta.info as Record<string, unknown>).Title, creator: (meta.info as Record<string, unknown>).Creator, producer: (meta.info as Record<string, unknown>).Producer }) : "");

const sizes = new Map<string, number>();
const fonts = new Map<string, number>();
const limit = Number(process.argv[3] ?? doc.numPages);
for (let n = 1; n <= Math.min(limit, doc.numPages); n++) {
  const page = await doc.getPage(n);
  const [x0, y0, x1, y1] = page.view as number[];
  const W = (x1 as number) - (x0 as number), H = (y1 as number) - (y0 as number);
  sizes.set(`${W.toFixed(0)}x${H.toFixed(0)}`, (sizes.get(`${W.toFixed(0)}x${H.toFixed(0)}`) ?? 0) + 1);

  const ops = await page.getOperatorList();
  const stack: M[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const images: string[] = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push([...ctm] as M);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = mul(args as unknown as M, ctm);
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      const w = Math.hypot(ctm[0], ctm[1]), h = Math.hypot(ctm[2], ctm[3]);
      let px = "";
      if (fn === OPS.paintImageXObject) {
        const obj = await new Promise<{ width: number; height: number } | null>((res) => { try { page.objs.get(args[0] as string, (o: unknown) => res(o as { width: number; height: number })); } catch { res(null); } });
        px = obj ? `${obj.width}x${obj.height}px ` : "";
      } else if (fn === OPS.paintInlineImageXObject) px = `${(args[0] as { width: number; height: number }).width}x${(args[0] as { width: number; height: number }).height}px `;
      images.push(`${fn === OPS.paintImageMaskXObject ? "mask " : ""}${px}at (${(ctm[4] - (x0 as number)).toFixed(0)},${(ctm[5] - (y0 as number)).toFixed(0)}) ${w.toFixed(0)}x${h.toFixed(0)}pt`);
    }
  }

  const tc = await page.getTextContent();
  const items = (tc.items as { str: string; transform: number[]; fontName: string; width: number; height: number }[]).filter((t) => t.str.trim());
  for (const t of items) fonts.set(t.fontName, (fonts.get(t.fontName) ?? 0) + 1);
  const text = items.map((t) => t.str).join(" ").replace(/\s+/g, " ").trim();
  console.log(`\n--- page ${n}: ${W.toFixed(0)}x${H.toFixed(0)}pt, ${images.length} image op(s), ${items.length} text item(s)`);
  for (const im of images.slice(0, 6)) console.log("   img", im);
  if (images.length > 6) console.log(`   … ${images.length - 6} more`);
  for (const t of items.slice(0, 4)) console.log(`   txt "${t.str.slice(0, 60)}" at (${(t.transform[4]! - (x0 as number)).toFixed(0)},${(t.transform[5]! - (y0 as number)).toFixed(0)}) size ${Math.abs(t.transform[3]!).toFixed(0)} ${t.fontName}`);
  if (text) console.log(`   text: ${text.slice(0, 160)}`);
}
console.log("\npage sizes:", [...sizes.entries()].map(([k, v]) => `${k} x${v}`).join(", "));
console.log("fonts:", [...fonts.entries()].map(([k, v]) => `${k} x${v}`).join(", "));
