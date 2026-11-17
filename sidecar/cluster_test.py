"""Phase B proof: do DINOv2 embeddings of head crops group the same character across pages?
Ground truth available: Gemini's main-boy flag (+ view, age). usage: python cluster_test.py"""
import json, os
import numpy as np
import torch
from PIL import Image
from scipy.cluster.hierarchy import fcluster, linkage
from transformers import AutoImageProcessor, AutoModel

MODEL = os.environ.get("EMB", "facebook/dinov2-base")
DEV = "mps" if torch.backends.mps.is_available() else "cpu"
PAGES = "../storage/stories/world-cup/pages"
pages = json.load(open("../out/gemini-heads.json"))["pages"]
proc = AutoImageProcessor.from_pretrained(MODEL)
model = AutoModel.from_pretrained(MODEL).to(DEV).eval()

items, crops = [], []
for p in pages:
    if not p["heads"]:
        continue
    img = Image.open(f"{PAGES}/p{p['page']:02d}-1.png").convert("RGB")
    for h in p["heads"]:
        b = h["box"]
        w, hh = b[2] - b[0], b[3] - b[1]
        if w < 24 or hh < 24:
            continue
        pad = 0.15
        c = img.crop((max(0, b[0] - pad * w), max(0, b[1] - pad * hh), min(img.width, b[2] + pad * w), min(img.height, b[3] + pad * hh)))
        side = max(c.size)
        sq = Image.new("RGB", (side, side), (255, 255, 255)); sq.paste(c, ((side - c.width) // 2, (side - c.height) // 2))
        items.append({"page": p["page"], "main": h["main"], "view": h["view"], "age": h["age"], "w": w})
        crops.append(sq)
embs = []
with torch.no_grad():
    for i in range(0, len(crops), 16):
        inp = proc(images=crops[i:i + 16], return_tensors="pt").to(DEV)
        o = model(**inp)
        embs.append(torch.nn.functional.normalize(o.pooler_output, dim=-1).cpu())
E = torch.cat(embs).numpy()
main = np.array([it["main"] for it in items])
print("heads", len(items), "main", int(main.sum()))
# nearest-neighbour test: for each main head, is its nearest other head also main?
S = E @ E.T
np.fill_diagonal(S, -1)
nn = S.argmax(1)
print("main heads whose nearest neighbour is also main:", int(sum(main[nn[i]] for i in np.where(main)[0])), "/", int(main.sum()))
for k in (1, 3, 5):
    top = np.argsort(-S, axis=1)[:, :k]
    print(f"top-{k} neighbours of main heads that are main: {np.mean([main[top[i]].mean() for i in np.where(main)[0]]):.2f}")
Z = linkage(E, "average", metric="cosine")
for t in (0.25, 0.35, 0.45):
    lab = fcluster(Z, t, "distance")
    best = max(set(lab), key=lambda c: (main & (lab == c)).sum())
    inb = (lab == best)
    print(f"thr {t}: clusters {len(set(lab))}; biggest main cluster holds {(main & inb).sum()}/{main.sum()} main heads, purity {(main & inb).sum() / inb.sum():.2f} (size {inb.sum()})")
np.save("../out/head-embeddings.npy", E)
json.dump(items, open("../out/head-embeddings.json", "w"))
