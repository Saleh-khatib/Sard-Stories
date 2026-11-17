"""Fine-tune RT-DETR (Apache-2.0) to detect heads in the story art, using Gemini's boxes as labels.
Held-out pages are never trained on. usage: python finetune.py [epochs]"""
import json, os, random, sys, time
import numpy as np
import torch
from PIL import Image, ImageEnhance
from transformers import RTDetrForObjectDetection, RTDetrImageProcessor

BASE = os.environ.get("BASE", "PekingU/rtdetr_r50vd")
EPOCHS = int(sys.argv[1]) if len(sys.argv) > 1 else 30
SIZE = int(os.environ.get("IMGSZ", "640"))
DEV = "mps" if torch.backends.mps.is_available() else "cpu"
PAGES = "../storage/stories/world-cup/pages"
OUT = "../storage/models/heads-rtdetr"
random.seed(7); torch.manual_seed(7)

gt = json.load(open("../out/gemini-heads.json"))["pages"]
with_heads = [p for p in gt if p["heads"]]
empty = [p for p in gt if not p["heads"]]
held = set(p["page"] for p in with_heads[2::3]) | set(p["page"] for p in empty[1::2])
train = [p for p in gt if p["page"] not in held]
test = [p for p in gt if p["page"] in held]
print(f"train {len(train)} pages ({sum(len(p['heads']) for p in train)} heads), held-out {len(test)} pages ({sum(len(p['heads']) for p in test)} heads)", flush=True)

proc = RTDetrImageProcessor.from_pretrained(BASE)
model = RTDetrForObjectDetection.from_pretrained(BASE, num_labels=1, ignore_mismatched_sizes=True,
                                                 id2label={0: "head"}, label2id={"head": 0}).to(DEV)

def load(p):
    return Image.open(f"{PAGES}/p{p['page']:02d}-1.png").convert("RGB")

def augment(img, boxes):
    W, H = img.size
    boxes = [list(b) for b in boxes]
    if random.random() < 0.5:
        img = img.transpose(Image.FLIP_LEFT_RIGHT)
        boxes = [[W - b[2], b[1], W - b[0], b[3]] for b in boxes]
    if random.random() < 0.6:  # random crop keeping most boxes
        s = random.uniform(0.6, 1.0)
        cw, ch = int(W * s), int(H * s)
        x0, y0 = random.randint(0, W - cw), random.randint(0, H - ch)
        nb = []
        for b in boxes:
            c = [max(b[0], x0) - x0, max(b[1], y0) - y0, min(b[2], x0 + cw) - x0, min(b[3], y0 + ch) - y0]
            if (c[2] - c[0]) * (c[3] - c[1]) >= 0.6 * (b[2] - b[0]) * (b[3] - b[1]):
                nb.append(c)
        img, boxes, (W, H) = img.crop((x0, y0, x0 + cw, y0 + ch)), nb, (cw, ch)
    img = ImageEnhance.Color(ImageEnhance.Brightness(img).enhance(random.uniform(0.85, 1.15))).enhance(random.uniform(0.85, 1.15))
    return img, boxes, W, H

def batch(items):
    imgs, labels = [], []
    for p in items:
        img, boxes, W, H = augment(load(p), [h["box"] for h in p["heads"]])
        imgs.append(img.resize((SIZE, SIZE)))
        boxes = [[max(0, min(b[0], b[2])), max(0, min(b[1], b[3])), min(W, max(b[0], b[2])), min(H, max(b[1], b[3]))] for b in boxes]
        boxes = [b for b in boxes if b[2] - b[0] >= 4 and b[3] - b[1] >= 4]
        cb =[[((b[0] + b[2]) / 2) / W, ((b[1] + b[3]) / 2) / H, (b[2] - b[0]) / W, (b[3] - b[1]) / H] for b in boxes]
        labels.append({"class_labels": torch.zeros(len(cb), dtype=torch.long), "boxes": torch.tensor(cb, dtype=torch.float32).reshape(-1, 4)})
    pix = proc(images=imgs, return_tensors="pt", do_resize=False)["pixel_values"]
    return pix.to(DEV), [{k: v.to(DEV) for k, v in l.items()} for l in labels]

def evaluate(pages, thr=0.3):
    model.eval()
    tot = found = main_tot = main_found = fp_pages = fp = 0
    for p in pages:
        img = load(p); W, H = img.size
        inp = proc(images=img.resize((SIZE, SIZE)), return_tensors="pt", do_resize=False).to(DEV)
        with torch.no_grad():
            out = model(**inp)
        res = proc.post_process_object_detection(out, threshold=thr, target_sizes=[(H, W)])[0]
        pb = (res["boxes"].cpu().numpy() * np.array([1, 1, 1, 1]))
        # model sees a square resize, so boxes come back already scaled to W,H via target_sizes
        used = set()
        for h in p["heads"]:
            best, bi = -1, 0.3
            for i, b in enumerate(pb):
                iw = max(0, min(h["box"][2], b[2]) - max(h["box"][0], b[0])); ih = max(0, min(h["box"][3], b[3]) - max(h["box"][1], b[1]))
                inter = iw * ih; u = (h["box"][2]-h["box"][0])*(h["box"][3]-h["box"][1]) + (b[2]-b[0])*(b[3]-b[1]) - inter
                v = inter / u if u else 0
                if v > bi and i not in used: best, bi = i, v
            tot += 1; found += best >= 0
            if h["main"]: main_tot += 1; main_found += best >= 0
            if best >= 0: used.add(best)
        extra = len(pb) - len(used)
        if not p["heads"] and len(pb): fp_pages += 1
        fp += extra
    model.train()
    return {"heads": tot, "found": found, "recall": round(found / max(tot, 1), 3), "main": f"{main_found}/{main_tot}", "extraBoxes": fp, "falsePeoplePages": fp_pages}

head_params = [p for n, p in model.named_parameters() if "backbone" not in n]
bb_params = [p for n, p in model.named_parameters() if "backbone" in n]
opt = torch.optim.AdamW([{"params": head_params, "lr": 1e-4}, {"params": bb_params, "lr": 1e-5}], weight_decay=1e-4)
model.train()
BS = 2
t0 = time.time()
for ep in range(1, EPOCHS + 1):
    random.shuffle(train)
    losses = []
    for i in range(0, len(train), BS):
        pix, labels = batch(train[i:i + BS])
        loss = model(pixel_values=pix, labels=labels).loss
        opt.zero_grad(); loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 0.1)
        opt.step(); losses.append(loss.item())
    msg = f"epoch {ep} loss {np.mean(losses):.3f} {time.time()-t0:.0f}s"
    if ep % 5 == 0 or ep == EPOCHS:
        msg += " held-out " + json.dumps(evaluate(test))
    print(msg, flush=True)
os.makedirs(OUT, exist_ok=True)
model.save_pretrained(OUT); proc.save_pretrained(OUT)
json.dump({"held_out_pages": sorted(held), "epochs": EPOCHS, "base": BASE}, open(f"{OUT}/split.json", "w"))
print("saved", OUT)
