"""Local masking sidecar. Run: .venv/bin/uvicorn server:app --port 8765
Detector (fine-tuned RT-DETR) finds heads; SAM 2 turns each box into a mask. Thresholds come per request from Settings."""
import base64, io, os
import numpy as np
import torch
import json
from fastapi import Body, FastAPI, File, Form, UploadFile
from PIL import Image
from transformers import AutoImageProcessor, AutoModel, RTDetrForObjectDetection, RTDetrImageProcessor, Sam2Model, Sam2Processor

DEV = "mps" if torch.backends.mps.is_available() else "cpu"
DETECTOR_DIR = os.environ.get("DETECTOR_DIR", "../storage/models/heads-rtdetr")
SAM_ID = os.environ.get("SAM", "facebook/sam2.1-hiera-large")
IMGSZ = int(os.environ.get("IMGSZ", "640"))
EMB_ID = os.environ.get("EMB", "facebook/dinov2-base")

app = FastAPI()
det_proc = RTDetrImageProcessor.from_pretrained(DETECTOR_DIR)
det = RTDetrForObjectDetection.from_pretrained(DETECTOR_DIR).to(DEV).eval()
sam_proc = Sam2Processor.from_pretrained(SAM_ID)
sam = Sam2Model.from_pretrained(SAM_ID).to(DEV).eval()
emb_proc = AutoImageProcessor.from_pretrained(EMB_ID)
emb = AutoModel.from_pretrained(EMB_ID).to(DEV).eval()


def png_b64(mask: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray((mask * 255).astype(np.uint8)).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def iou(a, b):
    iw = max(0, min(a[2], b[2]) - max(a[0], b[0])); ih = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    i = iw * ih; u = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - i
    return i / u if u else 0


@app.get("/health")
def health():
    return {"ok": True, "device": DEV, "detector": DETECTOR_DIR, "sam": SAM_ID}


@app.post("/heads")
async def heads(image: UploadFile = File(...), score_min: float = Form(0.3), nms_iou: float = Form(0.5),
                min_width_pct: float = Form(3.0), with_masks: bool = Form(True), face_point_y: float = Form(0.0),
                contain_max: float = Form(1.01), pad_scales: str = Form("1")):
    """Heads with a SAM mask each. face_point_y > 0 adds a positive point at the box's centre column, that far down the
    box (0.6 = a little below the middle, where the face is), so SAM keeps the face and not only a hat or hair.
    A box lying at least contain_max inside a bigger kept box is a part of that head found again (a face, a hat's bell),
    so it is dropped and the whole head kept, whichever scored higher. Above 1 turns this off.
    pad_scales ("1,3") also looks at the picture centred on a grey canvas that many times its size: the detector misses
    a close-up head that fills much of the picture, and finds it once it fills less of the frame. Boxes from every
    scale are mapped back to the picture and merged by the rules above; masks are always made on the picture itself."""
    img = Image.open(io.BytesIO(await image.read())).convert("RGB")
    W, H = img.size
    found_boxes, found_scores = [], []
    for k in sorted({max(1.0, float(s)) for s in pad_scales.split(",") if s.strip()} or {1.0}):
        PW, PH = round(W * k), round(H * k)
        ox, oy = (PW - W) // 2, (PH - H) // 2
        view = img
        if k > 1:
            view = Image.new("RGB", (PW, PH), (128, 128, 128))
            view.paste(img, (ox, oy))
        with torch.no_grad():
            inp = det_proc(images=view.resize((IMGSZ, IMGSZ)), return_tensors="pt", do_resize=False).to(DEV)
            res = det_proc.post_process_object_detection(det(**inp), threshold=score_min, target_sizes=[(PH, PW)])[0]
        for b, s in zip(res["boxes"].cpu().numpy(), res["scores"].cpu().numpy()):
            x0, y0, x1, y1 = b[0] - ox, b[1] - oy, b[2] - ox, b[3] - oy
            cx0, cy0, cx1, cy1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
            # A box mostly on the grey canvas is not a head in the picture.
            if cx1 <= cx0 or cy1 <= cy0 or (cx1 - cx0) * (cy1 - cy0) < 0.5 * (x1 - x0) * (y1 - y0):
                continue
            found_boxes.append([cx0, cy0, cx1, cy1]); found_scores.append(float(s))
    boxes = np.array(found_boxes, dtype=np.float32).reshape(-1, 4)
    scores = np.array(found_scores, dtype=np.float32)
    keep = []
    for i in np.argsort(-scores):
        b = boxes[i]
        if (b[2] - b[0]) / W * 100 < min_width_pct:
            continue
        if all(iou(b, boxes[j]) <= nms_iou for j in keep):
            keep.append(i)
    area = lambda b: (b[2] - b[0]) * (b[3] - b[1])
    def inside(a, b):  # share of a that lies inside b
        iw = max(0, min(a[2], b[2]) - max(a[0], b[0])); ih = max(0, min(a[3], b[3]) - max(a[1], b[1]))
        return iw * ih / area(a) if area(a) else 0
    keep = [i for i in keep if not any(j != i and area(boxes[j]) > area(boxes[i]) and inside(boxes[i], boxes[j]) >= contain_max for j in keep)]
    boxes, scores = boxes[keep], scores[keep]
    masks = []
    if with_masks and len(boxes):
        with torch.no_grad():
            if face_point_y > 0:
                pts = [[[[float((b[0] + b[2]) / 2), float(b[1] + face_point_y * (b[3] - b[1]))]] for b in boxes]]
                sin = sam_proc(images=img, input_boxes=[boxes.tolist()], input_points=pts, input_labels=[[[1] for _ in boxes]], return_tensors="pt").to(DEV)
            else:
                sin = sam_proc(images=img, input_boxes=[boxes.tolist()], return_tensors="pt").to(DEV)
            sout = sam(**sin, multimask_output=False)
            m = sam_proc.post_process_masks(sout.pred_masks.cpu(), sin["original_sizes"])[0]
        masks = [(x[0] > 0).numpy() for x in m]
    return {"width": W, "height": H, "heads": [
        {"box": [round(float(v)) for v in b], "score": round(float(s), 4),
         "maskPng": png_b64(masks[k]) if masks else None}
        for k, (b, s) in enumerate(zip(boxes, scores))]}


@app.post("/embed")
async def embed(image: UploadFile = File(...), boxes: str = Form(...), pad_pct: float = Form(0.0), masks: str = Form(""),
                mask: list[UploadFile] | None = File(None)):
    """One identity embedding per head box: tight square white-padded crop, background whited out when masks are given,
    DINOv2 CLS + mean patch features. Masks are PNGs the size of the page, one per box in order: as `mask` file parts
    (preferred; form text fields are capped at 1 MB, which a few full-size masks of a 4K page exceed) or as `masks`,
    a JSON list of base64 PNGs."""
    img = Image.open(io.BytesIO(await image.read())).convert("RGB")
    mlist = [base64.b64encode(await f.read()).decode() for f in mask] if mask else (json.loads(masks) if masks else [])
    crops = []
    for k, b in enumerate(json.loads(boxes)):
        src = img
        if k < len(mlist) and mlist[k]:
            m = np.array(Image.open(io.BytesIO(base64.b64decode(mlist[k]))).convert("L")) > 127
            arr = np.array(img); arr[~m] = 255; src = Image.fromarray(arr)
        w, h = b[2] - b[0], b[3] - b[1]
        p = pad_pct / 100
        c = src.crop((max(0, b[0] - p * w), max(0, b[1] - p * h), min(img.width, b[2] + p * w), min(img.height, b[3] + p * h)))
        side = max(c.size)
        sq = Image.new("RGB", (side, side), (255, 255, 255)); sq.paste(c, ((side - c.width) // 2, (side - c.height) // 2))
        crops.append(sq)
    out = []
    with torch.no_grad():
        for i in range(0, len(crops), 16):
            o = emb(**emb_proc(images=crops[i:i + 16], return_tensors="pt").to(DEV))
            f = torch.cat([o.pooler_output, o.last_hidden_state[:, 1:].mean(1)], -1)
            out += torch.nn.functional.normalize(f, dim=-1).cpu().tolist()
    return {"embeddings": out}


@app.post("/fit")
def fit(body: dict = Body(...)):
    """Learn a projection from the author's tagged heads: heads of one cast member are pulled together, others pushed apart.
    body: {embeddings: [[...]], labels: [str], dim: int, epochs: int}"""
    X = torch.tensor(body["embeddings"], dtype=torch.float32)
    names = sorted(set(body["labels"]))
    y = torch.tensor([names.index(l) for l in body["labels"]])
    torch.manual_seed(7)
    proj = torch.nn.Linear(X.shape[1], int(body.get("dim", 128)), bias=False)
    opt = torch.optim.Adam(proj.parameters(), lr=1e-3, weight_decay=1e-3)
    same = (y[:, None] == y[None, :]).float()
    eye = torch.eye(len(y), dtype=torch.bool)
    pos_cnt = (same * ~eye).sum(1)
    use = pos_cnt > 0
    if int(use.sum()) == 0:
        return {"projection": None, "loss": None, "note": "need at least two tagged heads of one character"}
    loss_v = None
    for _ in range(int(body.get("epochs", 300))):
        z = torch.nn.functional.normalize(proj(X), dim=-1)
        S = z @ z.T / 0.1
        logp = S - torch.logsumexp(S.masked_fill(eye, -1e9), dim=1, keepdim=True)
        loss = -(((logp * same * ~eye).sum(1) / pos_cnt.clamp(min=1))[use]).mean()
        opt.zero_grad(); loss.backward(); opt.step(); loss_v = float(loss)
    return {"projection": proj.weight.detach().T.tolist(), "loss": loss_v}
