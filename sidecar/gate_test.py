"""Does view-gating and colour help? Reuses embed_compare's items and saved embeddings."""
import json, random, sys
import numpy as np
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_predict
sys.argv = ["x"]
exec(open("embed_compare.py").read().split("base = main.mean()")[0])   # items, main, view, helpers

E = np.load("../out/emb-dinov2-base-0.0-True.npy")
E2 = np.load("../out/emb-dinov2-large-0.0-True.npy")
n = len(items)
known = np.array([v in ("front", "side", "back") for v in view])
print("heads with a known view:", int(known.sum()), "of", n)

# view prediction from the embedding itself (cross-validated)
pred = np.array(["?"] * n, dtype=object)
idx = np.where(known)[0]
pred[idx] = cross_val_predict(LogisticRegression(max_iter=2000, C=2.0), E[idx], view[idx], cv=5)
print("view prediction accuracy (5-fold):", round(float((pred[idx] == view[idx]).mean()), 3))

# colour features inside the mask: mean/std of RGB in hair-ish top band and the rest of the face
def colour(it):
    img = np.array(Image.open(it["img"]).convert("RGB")); m = np.array(Image.open(it["mask"]).convert("L")) > 127
    b = it["box"]; ys, xs = np.where(m)
    if len(ys) < 20: return np.zeros(12)
    top = ys.min() + 0.35 * (ys.max() - ys.min())
    hair = m & (np.arange(m.shape[0])[:, None] < top); face = m & ~hair
    f = []
    for part in (hair, face):
        px = img[part] if part.any() else img[m]
        f += list(px.mean(0) / 255) + list(px.std(0) / 255)
    return np.array(f)
C = np.stack([colour(it) for it in items])

def ap(scores, y):
    o = np.argsort(-scores); h = y[o]; p = np.cumsum(h) / (np.arange(len(h)) + 1)
    return float((p * h).sum() / max(h.sum(), 1))

def run(Z, gate=None, trials=60):
    random.seed(1); out = []
    Zn = Z / np.linalg.norm(Z, axis=1, keepdims=True); S = Zn @ Zn.T
    for _ in range(trials):
        seeds = []
        for v in ("front", "side", "back"):
            c = [i for i in range(n) if main[i] and view[i] == v]
            if c: seeds.append(random.choice(c))
        rest = np.array([i for i in range(n) if i not in seeds])
        sc = np.zeros(len(rest))
        for k, i in enumerate(rest):
            cand = [s for s in seeds if gate is None or gate[i] == view[s]] or seeds
            sc[k] = max(S[i, s] for s in cand)
        out.append(ap(sc, main[rest]))
    return np.mean(out)

Cz = (C - C.mean(0)) / (C.std(0) + 1e-6)
print("baseline dinov2-base masked tight        AP", round(run(E), 3))
print("+ gate by predicted view                 AP", round(run(E, gate=pred), 3))
print("+ gate by TRUE view (upper bound)        AP", round(run(E, gate=view), 3))
for w in (0.05, 0.1, 0.2):
    print(f"+ colour features weight {w}              AP", round(run(np.hstack([E, w * Cz])), 3))
    print(f"+ colour + gate by predicted view  w={w}  AP", round(run(np.hstack([E, w * Cz]), gate=pred), 3))
print("dinov2-large + gate by predicted view    AP", round(run(E2, gate=pred), 3))
