"""Local illustration upscaler (Real-ESRGAN via spandrel). The model enlarges 4x; the result is only ever scaled DOWN (Lanczos) to the target width.
usage: python upscale.py IN.png OUT.png [target_width=4096] [model=../storage/models/realesrgan/RealESRGAN_x4plus_anime_6B.pth]"""
import sys, time
import numpy as np
import torch
from PIL import Image
from spandrel import ModelLoader

src, dst = sys.argv[1], sys.argv[2]
target_w = int(sys.argv[3]) if len(sys.argv) > 3 else 4096
weights = sys.argv[4] if len(sys.argv) > 4 else "../storage/models/realesrgan/RealESRGAN_x4plus_anime_6B.pth"
dev = "mps" if torch.backends.mps.is_available() else "cpu"
model = ModelLoader().load_from_file(weights).to(dev).eval()
scale = model.scale
img = Image.open(src).convert("RGB")
W, H = img.size
arr = np.asarray(img)
out = np.zeros((H * scale, W * scale, 3), dtype=np.uint8)
TILE, PAD = 320, 24
t0 = time.time()
with torch.no_grad():
    for y in range(0, H, TILE):
        for x in range(0, W, TILE):
            y0, x0 = max(0, y - PAD), max(0, x - PAD)
            y1, x1 = min(H, y + TILE + PAD), min(W, x + TILE + PAD)
            t = torch.from_numpy(arr[y0:y1, x0:x1]).permute(2, 0, 1).float().div(255).unsqueeze(0).to(dev)
            o = model(t).clamp(0, 1).squeeze(0).permute(1, 2, 0).mul(255).round().byte().cpu().numpy()
            cy0, cx0 = (y - y0) * scale, (x - x0) * scale
            h, w = min(TILE, H - y) * scale, min(TILE, W - x) * scale
            out[y * scale:y * scale + h, x * scale:x * scale + w] = o[cy0:cy0 + h, cx0:cx0 + w]
big = Image.fromarray(out)
if target_w > big.width:
    raise SystemExit(f"target {target_w} is larger than the model output {big.width}: refusing to enlarge further")
if target_w < big.width:
    big = big.resize((target_w, round(H * target_w / W)), Image.LANCZOS)
big.save(dst, format="PNG", compress_level=6)
print(f"{W}x{H} -> {big.width}x{big.height} (model {scale}x -> {W*scale}x{H*scale}) in {time.time()-t0:.0f}s on {dev}")
