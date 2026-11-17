"""Simulate an author seeding the main character with a few tagged heads; every other head is assigned by similarity.
Raw DINOv2 vs a small projection trained on train-page labels. Seeds come from train pages, scoring on held-out pages.
Only label available: Gemini's main-boy flag, so this tests one identity (main vs everyone else)."""
import json, random
import numpy as np
import torch

E = np.load("../out/head-embeddings.npy")
items = json.load(open("../out/head-embeddings.json"))
main = np.array([it["main"] for it in items])
page = np.array([it["page"] for it in items])
view = np.array([it["view"] for it in items])
pages = sorted(set(page))
random.seed(3); np.random.seed(3); torch.manual_seed(3)

def f1_at_best(sim_max, y):
    best = (0, 0, 0, 0)
    for t in np.linspace(0.2, 0.95, 76):
        p = sim_max >= t
        tp = (p & y).sum(); fp = (p & ~y).sum(); fn = (~p & y).sum()
        pr = tp / max(tp + fp, 1); rc = tp / max(tp + fn, 1); f = 2 * pr * rc / max(pr + rc, 1e-9)
        if f > best[0]: best = (f, pr, rc, t)
    return best

def pick_seeds(train_idx, n_per_view):
    seeds = []
    for v in ("front", "side", "back"):
        cand = [i for i in train_idx if main[i] and view[i] == v]
        random.shuffle(cand)
        seeds += cand[:n_per_view]
    return seeds

def train_proj(train_idx, epochs=300):
    X = torch.tensor(E[train_idx]); y = torch.tensor(main[train_idx].astype(np.int64))
    proj = torch.nn.Linear(E.shape[1], 128, bias=False)
    opt = torch.optim.Adam(proj.parameters(), lr=1e-3, weight_decay=1e-3)
    for _ in range(epochs):
        z = torch.nn.functional.normalize(proj(X), dim=-1)
        S = z @ z.T / 0.1
        same = (y[:, None] == y[None, :]).float() * (y[:, None] == 1).float()  # pull main heads together, push others away
        mask = ~torch.eye(len(y), dtype=torch.bool)
        logp = S - torch.logsumexp(S.masked_fill(~mask, -1e9), dim=1, keepdim=True)
        pos = (same * mask).sum(1).clamp(min=1)
        loss = -((logp * same * mask).sum(1) / pos)[y == 1].mean()
        opt.zero_grad(); loss.backward(); opt.step()
    return proj

def trial(n_per_view, tuned):
    heldp = set(random.sample(pages, len(pages) // 3))
    test_idx = [i for i in range(len(items)) if page[i] in heldp]
    train_idx = [i for i in range(len(items)) if page[i] not in heldp]
    seeds = pick_seeds(train_idx, n_per_view)
    if not seeds or not any(main[i] for i in test_idx):
        return None
    Z = E
    if tuned:
        proj = train_proj(train_idx)
        with torch.no_grad():
            Z = torch.nn.functional.normalize(proj(torch.tensor(E)), dim=-1).numpy()
    sim = Z[test_idx] @ Z[seeds].T
    return f1_at_best(sim.max(1), main[test_idx])

for n in (1, 2, 3):
    for tuned in (False, True):
        rs = [r for r in (trial(n, tuned) for _ in range(12)) if r]
        f, pr, rc = (np.mean([r[k] for r in rs]) for k in (0, 1, 2))
        print(f"seeds/view={n} ({'tuned' if tuned else 'raw  '}): F1 {f:.2f}  precision {pr:.2f}  recall {rc:.2f}  ({len(rs)} trials)")
