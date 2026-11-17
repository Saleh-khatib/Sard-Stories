import random, sys
import numpy as np
sys.argv = ["x"]
exec(open("embed_compare.py").read().split("base = main.mean()")[0])
E = np.load("../out/emb-dinov2-base-0.0-True.npy"); n = len(items)
Cn = E / np.linalg.norm(E, axis=1, keepdims=True); S = Cn @ Cn.T
page = np.array([it["page"] for it in items])
area = np.array([(it["box"][2]-it["box"][0])*(it["box"][3]-it["box"][1]) for it in items], float)
share = np.zeros(n); largest = np.zeros(n); count = np.zeros(n)
for p in set(page):
    ix = np.where(page == p)[0]; a = area[ix]
    share[ix] = a / a.sum(); largest[ix] = (a == a.max()); count[ix] = len(ix)
print("main boy is the largest head on its page:", round(float(largest[main].mean()), 2), "| heads that are largest overall:", round(float(largest.mean()), 2))
print("main boy pages with >1 main head:", int(sum(1 for p in set(page) if main[page == p].sum() > 1)), "of", int(sum(1 for p in set(page) if main[page == p].any())))
def ap(scores, y):
    o = np.argsort(-scores); h = y[o]; pr = np.cumsum(h) / (np.arange(len(h)) + 1); return float((pr * h).sum() / max(h.sum(), 1))
def run(mode, w, trials=60):
    random.seed(1); out = []
    for _ in range(trials):
        seeds = []
        for v in ("front", "side", "back"):
            c = [i for i in range(n) if main[i] and view[i] == v]
            if c: seeds.append(random.choice(c))
        rest = np.array([i for i in range(n) if i not in seeds])
        sim = S[np.ix_(rest, seeds)].max(1); sc = sim.copy()
        if mode == "size": sc = sim + w * largest[rest]
        if mode == "share": sc = sim + w * share[rest]
        if mode == "pagemax":  # on each page only the best-matching head keeps its score, the rest are demoted
            for p in set(page[rest]):
                ix = np.where(page[rest] == p)[0]; best = ix[np.argmax(sim[ix])]
                for k in ix:
                    if k != best: sc[k] = sim[k] - w
        if mode == "both":
            sc = sim + w * largest[rest]
            for p in set(page[rest]):
                ix = np.where(page[rest] == p)[0]; best = ix[np.argmax(sc[ix])]
                for k in ix:
                    if k != best: sc[k] -= w
        out.append(ap(sc, main[rest]))
    return round(float(np.mean(out)), 3)
print("similarity only            AP", run("none", 0))
for w in (0.05, 0.1, 0.2): print(f"+ largest-on-page w={w}     AP", run("size", w))
for w in (0.05, 0.1, 0.2): print(f"+ page share w={w}         AP", run("share", w))
for w in (0.05, 0.1, 0.2): print(f"+ one hero per page w={w}   AP", run("pagemax", w))
for w in (0.1, 0.2): print(f"+ largest AND one/page w={w} AP", run("both", w))
