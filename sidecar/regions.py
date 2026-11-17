"""Local region finder: Grounding DINO (open-vocabulary boxes) + SAM 2 (masks).
Models and thresholds are arguments, never constants, so Settings can drive them."""
import numpy as np
import torch
from PIL import Image
from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor, Sam2Model, Sam2Processor

DEVICE = "mps" if torch.backends.mps.is_available() else "cpu"


class RegionFinder:
    def __init__(self, detector_id: str, sam_id: str):
        self.det_proc = AutoProcessor.from_pretrained(detector_id)
        self.det = AutoModelForZeroShotObjectDetection.from_pretrained(detector_id).to(DEVICE).eval()
        self.sam_proc = Sam2Processor.from_pretrained(sam_id)
        self.sam = Sam2Model.from_pretrained(sam_id).to(DEVICE).eval()

    @torch.no_grad()
    def boxes(self, img: Image.Image, text: str, box_thr: float, text_thr: float):
        inp = self.det_proc(images=img, text=text, return_tensors="pt").to(DEVICE)
        out = self.det(**inp)
        res = self.det_proc.post_process_grounded_object_detection(
            out, inp.input_ids, threshold=box_thr, text_threshold=text_thr,
            target_sizes=[img.size[::-1]],
        )[0]
        labels = res.get("text_labels", res.get("labels"))
        return res["boxes"].cpu().numpy(), res["scores"].cpu().numpy(), list(labels)

    @torch.no_grad()
    def masks(self, img: Image.Image, boxes: np.ndarray):
        if len(boxes) == 0:
            return []
        inp = self.sam_proc(images=img, input_boxes=[boxes.tolist()], return_tensors="pt").to(DEVICE)
        out = self.sam(**inp, multimask_output=False)
        m = self.sam_proc.post_process_masks(out.pred_masks.cpu(), inp["original_sizes"])[0]
        return [(x[0] > 0).numpy() for x in m]


def nms(boxes, scores, iou_thr):
    order = np.argsort(-scores)
    keep = []
    for i in order:
        ok = True
        for j in keep:
            a, b = boxes[i], boxes[j]
            iw = max(0, min(a[2], b[2]) - max(a[0], b[0]))
            ih = max(0, min(a[3], b[3]) - max(a[1], b[1]))
            inter = iw * ih
            u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
            if u > 0 and inter / u > iou_thr:
                ok = False
                break
        if ok:
            keep.append(i)
    return keep
