"""Batch Real-ESRGAN upscale of every PNG in a folder. Loads the model once, writes lossless PNGs with the same file names, skips finished files.
usage: python upscale_batch.py IN_DIR OUT_DIR [target_width=4096] [cap|nocap] [weights]
weights defaults to the anime model; RealESRGAN_x4plus.pth (general) suits painted-realistic art.
With "cap", an image whose 4x output is narrower than target_width keeps the 4x output width instead of failing (never enlarged beyond the model)."""
import os, sys, time
import numpy as np
import torch
from PIL import Image
from spandrel import ModelLoader

src_dir, dst_dir = sys.argv[1], sys.argv[2]
target_w = int(sys.argv[3]) if len(sys.argv) > 3 else 4096
cap = len(sys.argv) > 4 and sys.argv[4] == "cap"
weights = sys.argv[5] if len(sys.argv) > 5 else "../storage/models/realesrgan/RealESRGAN_x4plus_anime_6B.pth"
dev = "mps" if torch.backends.mps.is_available() else "cpu"
model = ModelLoader().load_from_file(weights).to(dev).eval()
scale = model.scale
TILE, PAD = 320, 24
os.makedirs(dst_dir, exist_ok=True)

def upscale(img):
    W, H = img.size
    arr = np.asarray(img)
    out = np.zeros((H * scale, W * scale, 3), dtype=np.uint8)
    with torch.no_grad():
        for y in range(0, H, TILE):
            for x in range(0, W, TILE):
                y0, x0, y1, x1 = max(0, y - PAD), max(0, x - PAD), min(H, y + TILE + PAD), min(W, x + TILE + PAD)
                t = torch.from_numpy(np.ascontiguousarray(arr[y0:y1, x0:x1])).permute(2, 0, 1).float().div(255).unsqueeze(0).to(dev)
                o = model(t).clamp(0, 1).squeeze(0).permute(1, 2, 0).mul(255).round().byte().cpu().numpy()
                cy0, cx0 = (y - y0) * scale, (x - x0) * scale
                h, w = min(TILE, H - y) * scale, min(TILE, W - x) * scale
                out[y * scale:y * scale + h, x * scale:x * scale + w] = o[cy0:cy0 + h, cx0:cx0 + w]
    big = Image.fromarray(out)
    tw = min(target_w, big.width) if cap else target_w
    if tw > big.width:
        raise ValueError(f"target {target_w} is larger than the model output {big.width}")
    if tw < big.width:
        big = big.resize((tw, round(H * tw / W)), Image.LANCZOS)
    return big

files = sorted([f for f in os.listdir(src_dir) if f.lower().endswith(".png")], key=lambda f: (0, int(f[:-4])) if f[:-4].isdigit() else (1, f))
ok = failed = skipped = 0
t_all = time.time()
for i, f in enumerate(files, 1):
    dst = os.path.join(dst_dir, f)
    if os.path.exists(dst):
        skipped += 1
        print(f"[{i}/{len(files)}] skip {f} (already done)", flush=True)
        continue
    t0 = time.time()
    try:
        img = Image.open(os.path.join(src_dir, f)).convert("RGB")
        big = upscale(img)
        tmp = dst + ".part"
        big.save(tmp, format="PNG", compress_level=6)
        os.replace(tmp, dst)
        ok += 1
        print(f"[{i}/{len(files)}] ok {f} {img.width}x{img.height} -> {big.width}x{big.height} {time.time()-t0:.0f}s", flush=True)
    except Exception as e:
        failed += 1
        print(f"[{i}/{len(files)}] FAILED {f}: {str(e)[:200]}", flush=True)
print(f"DONE ok={ok} failed={failed} skipped={skipped} total={time.time()-t_all:.0f}s", flush=True)
