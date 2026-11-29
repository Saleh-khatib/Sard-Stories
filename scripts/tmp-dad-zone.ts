// One-off: rebuild one zone as its tight head outline grown by GROW px (instead of a big blob), taking no one else's head;
// the neighbouring zone gives up background within GAP px of it. Writes both to OUTDIR.
// usage: OUTDIR GROW GAP zone tight neighbourZone neighbourTight
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { distanceToZero, invert } from "../src/pipeline/maskops";
const [outDir, growS, gapS, zP, tP, nzP, ntP] = process.argv.slice(2) as string[];
const grow = Number(growS), gap = Number(gapS);
await mkdir(outDir!, { recursive: true });
const read = async (p: string) => { const { data, info } = await sharp(p).extractChannel(0).raw().toBuffer({ resolveWithObject: true }); return { bin: Uint8Array.from(data, (v) => (v > 127 ? 1 : 0)), w: info.width, h: info.height }; };
const [z, t, nz, nt] = await Promise.all([zP!, tP!, nzP!, ntP!].map(read));
const { w: W, h: H } = z!; const N = W * H;
const dT = distanceToZero(invert(t!.bin), W, H);
const zone = new Uint8Array(N);
for (let i = 0; i < N; i++) if (dT[i]! <= grow && !nt!.bin[i]) zone[i] = 1;
const dZ = distanceToZero(invert(zone), W, H);
const nzone = Uint8Array.from(nz!.bin);
for (let i = 0; i < N; i++) if (nzone[i] && !nt!.bin[i] && dZ[i]! <= gap) nzone[i] = 0;
let ov = 0, a = 0, b = 0, c = 0, d = 0; for (let i = 0; i < N; i++) { if (zone[i] && nzone[i]) ov++; a += z!.bin[i]!; b += zone[i]!; c += nz!.bin[i]!; d += nzone[i]!; }
const name = (p: string) => p.split("/").pop()!;
await sharp(Buffer.from(zone.map((v) => v * 255)), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${outDir}/${name(zP!)}`);
await sharp(Buffer.from(nzone.map((v) => v * 255)), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${outDir}/${name(nzP!)}`);
console.log(`zone ${a} -> ${b}, neighbour ${c} -> ${d}, overlap ${ov}`);
