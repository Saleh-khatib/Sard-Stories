"""Head-to-head test: local heads on the story pages. Writes out/local-test/pNN.png + results.json.
usage: python run_test.py PAGES_DIR OUT_DIR [pages comma list]"""
import json, sys, time, os, glob, re
import numpy as np
from PIL import Image
from scipy import ndimage
from regions import RegionFinder, nms

DETECTOR = os.environ.get("DETECTOR", "IDEA-Research/grounding-dino-base")
SAM = os.environ.get("SAM", "facebook/sam2.1-hiera-large")
PROMPT = os.environ.get("PROMPT", "a human head.")
CLIP_ID = os.environ.get("CLIP", "openai/clip-vit-base-patch32")
CLIP_MIN = float(os.environ.get("CLIP_MIN", "0.5"))
POS = "a cartoon illustration of a person's head"
NEGS = ["a soccer ball", "a goal net", "a football pitch", "a pattern of doodles", "a scoreboard", "a trophy", "a flag"]
BOX_THR = float(os.environ.get("BOX_THR", "0.3"))
TEXT_THR = float(os.environ.get("TEXT_THR", "0.25"))
MIN_W = float(os.environ.get("MIN_W", "0.03"))   # skip heads narrower than 3% of page width (same rule as Gemini run)
NMS_IOU = float(os.environ.get("NMS_IOU", "0.5"))
GROW = float(os.environ.get("GROW_PCT", "0.12"))

pages_dir, out_dir = sys.argv[1], sys.argv[2]
only = set(int(x) for x in sys.argv[3].split(",")) if len(sys.argv) > 3 else None
os.makedirs(out_dir, exist_ok=True)
rf = RegionFinder(DETECTOR, SAM)
import torch
from transformers import CLIPModel, CLIPProcessor
_cm = CLIPModel.from_pretrained(CLIP_ID).eval(); _cp = CLIPProcessor.from_pretrained(CLIP_ID)
def clip_head(img, b):
    crop = img.crop((int(b[0]), int(b[1]), int(b[2]), int(b[3])))
    with torch.no_grad():
        inp = _cp(text=[POS] + NEGS, images=crop, return_tensors="pt", padding=True)
        p = _cm(**inp).logits_per_image.softmax(-1)[0]
    return float(p[0])
COL = [(230, 57, 70), (69, 123, 157), (42, 157, 143), (233, 196, 106), (155, 93, 229), (244, 162, 97)]
results = []
for path in sorted(glob.glob(os.path.join(pages_dir, "*.png"))):
    n = int(re.findall(r"\d+", os.path.basename(path))[0])
    if only and n not in only:
        continue
    t0 = time.time()
    img = Image.open(path).convert("RGB")
    W, H = img.size
    boxes, scores, labels = rf.boxes(img, PROMPT, BOX_THR, TEXT_THR)
    ok = [i for i in range(len(boxes)) if clip_head(img, boxes[i]) >= CLIP_MIN]
    boxes, scores = boxes[ok], scores[ok]
    keep = [i for i in nms(boxes, scores, NMS_IOU) if (boxes[i][2] - boxes[i][0]) / W >= MIN_W]
    boxes, scores = boxes[keep], scores[keep]
    masks = rf.masks(img, boxes)
    rows, grown = [], []
    for k, (b, s, m) in enumerate(zip(boxes, scores, masks)):
        if m.sum() == 0:
            continue
        ys, xs = np.where(m)
        g = int(GROW * (ys.max() - ys.min() + 1))
        d = ndimage.distance_transform_edt(~m)
        gm = d <= g
        grown.append(gm)
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        rows.append({"head": k + 1, "score": round(float(s), 3), "containsClick": bool(m[int(cy), int(cx)]),
                     "areaPct": round(100 * m.sum() / (W * H), 3), "box": [round(float(v)) for v in b]})
    ov = sum(1 for i in range(len(grown)) for j in range(i + 1, len(grown)) if (grown[i] & grown[j]).any())
    arr = np.array(img).astype(np.float32)
    for k, gm in enumerate(grown):
        c = np.array(COL[k % len(COL)], dtype=np.float32)
        arr[gm] = arr[gm] * 0.55 + c * 0.45
    ov_img = Image.fromarray(arr.astype(np.uint8))
    ov_img.thumbnail((640, 640))
    ov_img.save(os.path.join(out_dir, f"p{n:02d}.png"))
    secs = round(time.time() - t0, 1)
    results.append({"page": n, "heads": len(rows), "overlaps": ov, "secs": secs, "rows": rows})
    print(f"p{n}: {len(rows)} head(s) overlaps={ov} {secs}s", flush=True)
json.dump({"detector": DETECTOR, "sam": SAM, "prompt": PROMPT, "growPct": GROW, "results": results},
          open(os.path.join(out_dir, "results.json"), "w"), indent=1)
print("done", len(results), "pages")
