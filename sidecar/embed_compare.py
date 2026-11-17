"""Compare embedding models and crop styles for matching the same character across pages.
Protocol: pick 1 random main-boy head per view as seeds, rank every other head by best similarity to a seed, score average precision
for 'is the main boy'. Averaged over many random seed draws. Ground truth: Gemini's main flag, matched to detections by box overlap."""
import json, random, sqlite3, sys
import numpy as np
import torch
from PIL import Image
from transformers import AutoImageProcessor, AutoModel, CLIPModel, CLIPProcessor

DEV = "mps" if torch.backends.mps.is_available() else "cpu"
db = sqlite3.connect("../storage/app.sqlite")
rows = db.execute("select h.id, h.box, h.mask_path, p.number, p.image_path from head_detections h join story_pages p on p.id=h.page_id").fetchall()
gt = {p["page"]: p["heads"] for p in json.load(open("../out/gemini-heads.json"))["pages"]}

def iou(a, b):
    iw = max(0, min(a[2], b[2]) - max(a[0], b[0])); ih = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    i = iw * ih; u = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - i
    return i / u if u else 0

items = []
for hid, box, mask_path, page, img_path in rows:
    box = json.loads(box)
    best = (0.3, False, "")
    for g in gt.get(page, []):
        v = iou(box, g["box"])
        if v > best[0]: best = (v, g["main"], g["view"])
    if box[2] - box[0] < 24 or box[3] - box[1] < 24: continue
    items.append({"id": hid, "box": box, "mask": "../" + mask_path, "img": "../" + img_path, "page": page, "main": best[1], "view": best[2]})
main = np.array([it["main"] for it in items]); view = np.array([it["view"] for it in items])
print("heads", len(items), "main", int(main.sum()), flush=True)

def crop(it, pad, use_mask):
    img = Image.open(it["img"]).convert("RGB")
    b = it["box"]; w, h = b[2]-b[0], b[3]-b[1]
    if use_mask:
        m = np.array(Image.open(it["mask"]).convert("L")) > 127
        arr = np.array(img); arr[~m] = 255; img = Image.fromarray(arr)
    c = img.crop((max(0, b[0]-pad*w), max(0, b[1]-pad*h), min(img.width, b[2]+pad*w), min(img.height, b[3]+pad*h)))
    side = max(c.size); sq = Image.new("RGB", (side, side), (255, 255, 255)); sq.paste(c, ((side-c.width)//2, (side-c.height)//2))
    return sq

def embed_all(name, pad, use_mask):
    crops = [crop(it, pad, use_mask) for it in items]
    out = []
    with torch.no_grad():
        if name.startswith("openai/clip") or "siglip" in name:
            proc = CLIPProcessor.from_pretrained(name) if "clip" in name else AutoImageProcessor.from_pretrained(name)
            model = (CLIPModel if "clip" in name else AutoModel).from_pretrained(name).to(DEV).eval()
            for i in range(0, len(crops), 16):
                inp = proc(images=crops[i:i+16], return_tensors="pt").to(DEV)
                f = model.get_image_features(pixel_values=inp["pixel_values"])
                out.append(torch.nn.functional.normalize(f if torch.is_tensor(f) else f.pooler_output, dim=-1).cpu())
        else:
            proc = AutoImageProcessor.from_pretrained(name); model = AutoModel.from_pretrained(name).to(DEV).eval()
            for i in range(0, len(crops), 16):
                o = model(**proc(images=crops[i:i+16], return_tensors="pt").to(DEV))
                cls = o.pooler_output; mean = o.last_hidden_state[:, 1:].mean(1)
                out.append(torch.nn.functional.normalize(torch.cat([cls, mean], -1), dim=-1).cpu())
    return torch.cat(out).numpy()

def avg_precision(scores, y):
    order = np.argsort(-scores); hit = y[order]; prec = np.cumsum(hit) / (np.arange(len(hit)) + 1)
    return float((prec * hit).sum() / max(hit.sum(), 1))

def evaluate(E, trials=60):
    random.seed(1); aps = []
    S = E @ E.T
    for _ in range(trials):
        seeds = []
        for v in ("front", "side", "back"):
            c = [i for i in range(len(items)) if main[i] and view[i] == v]
            if c: seeds.append(random.choice(c))
        rest = np.array([i for i in range(len(items)) if i not in seeds])
        aps.append(avg_precision(S[np.ix_(rest, seeds)].max(1), main[rest]))
    return np.mean(aps)

base = main.mean()
print(f"random baseline AP ~ {base:.2f}", flush=True)
configs = [(m, p, mk) for m in ["facebook/dinov2-base", "facebook/dinov2-small", "facebook/dinov2-large", "openai/clip-vit-base-patch32", "openai/clip-vit-large-patch14"]
           for p, mk in [(0.15, False), (0.0, False), (0.0, True)]]
for name, pad, mk in configs:
    try:
        E = embed_all(name, pad, mk)
        print(f"{name:32s} pad {pad:.2f} masked {str(mk):5s} AP {evaluate(E):.3f}", flush=True)
        np.save(f"../out/emb-{name.split('/')[-1]}-{pad}-{mk}.npy", E)
    except Exception as e:
        print(name, "failed:", str(e)[:100], flush=True)
