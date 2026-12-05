import sharp from "sharp";
const [f, l, t, w, h, thr] = [process.argv[2]!, ...process.argv.slice(3).map(Number)] as [string, number, number, number, number, number];
const b = await sharp(f).removeAlpha().extract({ left: l, top: t, width: w, height: h }).raw().toBuffer();
const n = w * h, m = new Uint8Array(n);
for (let k = 0; k < n; k++) if (b[k * 3]! - Math.max(b[k * 3 + 1]!, b[k * 3 + 2]!) > thr) m[k] = 1;
const lab = new Int32Array(n); let id = 0; const out = [];
for (let s = 0; s < n; s++) { if (!m[s] || lab[s]) continue; id++; const st = [s]; lab[s] = id; let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, a = 0;
  while (st.length) { const p = st.pop()!, x = p % w, y = (p / w) | 0; a++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < n && m[q] && !lab[q]) { lab[q] = id; st.push(q); } }
  if (a > 20) out.push({ id, a, x0: x0 + l, x1: x1 + l, y0: y0 + t, y1: y1 + t }); }
console.log(out.map((o) => JSON.stringify(o)).join("\n"));
