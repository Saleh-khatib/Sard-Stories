import sharp from "sharp";
import type { PhotoCheck } from "../db/schema";
import type { OrdersSettings } from "../settings/schema";

/** Edge contrast: variance of the Laplacian on the greyscale photo at up to 1024 px. Low means blurry. */
export async function sharpness(image: Buffer): Promise<number> {
  const { data, info } = await sharp(image).rotate().greyscale().resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  let n = 0, s = 0, s2 = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const v = 4 * data[i]! - data[i - 1]! - data[i + 1]! - data[i - W]! - data[i + W]!;
      s += v; s2 += v * v; n++;
    }
  }
  return n ? s2 / n - (s / n) ** 2 : 0;
}

/**
 * The order form's photo check: big enough, sharp enough, one face. Each finding is a warning the operator reads
 * before going on; none blocks. `countFaces` is the local head detector; when it is off or unreachable the face is
 * not checked, and the check says so.
 */
export async function checkPhoto(image: Buffer, st: OrdersSettings, countFaces?: (img: Buffer) => Promise<number>): Promise<PhotoCheck> {
  let meta;
  try {
    meta = await sharp(image).metadata();
  } catch {
    throw new Error("The photo could not be read. Use a JPEG or PNG.");
  }
  if (!meta.width || !meta.height || !["jpeg", "png", "webp", "heif"].includes(meta.format ?? "")) throw new Error("The photo could not be read. Use a JPEG or PNG.");
  // EXIF orientations 5 to 8 turn the picture a quarter: the sides swap.
  const [width, height] = (meta.orientation ?? 1) >= 5 ? [meta.height, meta.width] : [meta.width, meta.height];
  const warnings: string[] = [];
  if (Math.min(width, height) < st.photoMinSidePx) warnings.push(`The photo is small (${width} × ${height} px); a side of at least ${st.photoMinSidePx} px keeps the likeness.`);
  const sharp_ = Math.round((await sharpness(image)) * 10) / 10;
  if (sharp_ < st.photoSharpnessMin) warnings.push("The photo looks blurry; a sharper one gives a better likeness.");
  let faces: number | null = null;
  if (st.photoFaceCheck && countFaces) {
    try {
      faces = await countFaces(image);
      if (faces === 0) warnings.push("No face was found. Use a photo where the child faces the camera.");
      else if (faces > 1) warnings.push(`${faces} faces were found. Use a photo of the child alone.`);
    } catch {
      warnings.push("The face could not be checked: the local masking service is not running.");
    }
  }
  return { width, height, sharpness: sharp_, faces, warnings };
}
