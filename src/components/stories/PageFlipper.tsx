"use client";

import { ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { motion } from "motion/react";
import dynamic from "next/dynamic";
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tween } from "@/lib/motion";
import { previewUrl } from "../scenes/data";
import { bookPages, type PageSize } from "@/stories/book";
import { IconButton, Kbd } from "../ui";
import type { TextStyle } from "@/settings/schema";
import { pxPerMm } from "@/stories/text-style";
import type { BookPreview } from "./data";
import type { PreviewText } from "@/stories/library";
import type { SlotValue } from "@/stories/tokens";
import { TextLayer, drawnSlots } from "./text-layer";

// The flip book touches the DOM on load, so it only runs in the browser.
const HTMLFlipBook = dynamic(() => import("react-pageflip"), { ssr: false });

type FlipApi = { pageFlip: () => { flipNext: () => void; flipPrev: () => void } | undefined };

type PageProps = {
  src: string | null; n: number; half: "left" | "right" | null; pic: { width: number; height: number } | null;
  pageW: number; pageH: number; texts: PreviewText[]; slots: Record<string, SlotValue>; rtl: boolean;
  styles: TextStyle[] | undefined; size: PageSize | null;
};

/**
 * One book page: a whole single picture, or one half of a spread (the spread drawn across two pages' width and
 * shifted). The picture keeps its shape, centred; its text is drawn over it at the same scale.
 */
const Page = forwardRef<HTMLDivElement, PageProps>(function Page({ src, n, half, pic, pageW, pageH, texts, slots, rtl, styles, size }, ref) {
  const sheetW = half ? 2 * pageW : pageW;
  const s = pic ? Math.min(sheetW / pic.width, pageH / pic.height) : 0;
  const dw = pic ? pic.width * s : sheetW, dh = pic ? pic.height * s : pageH;
  return (
    <div ref={ref} className="overflow-hidden bg-white">
      {src && (
        <div className="relative size-full overflow-hidden">
          <div className="absolute top-0" style={{ left: half === "right" ? -pageW : 0, width: sheetW, height: pageH }}>
            <div className="absolute text-black" style={{ left: (sheetW - dw) / 2, top: (pageH - dh) / 2, width: dw, height: dh }}>
              <img src={src} alt={half ? `Page ${n}, ${half} half of a spread` : `Page ${n}`} loading="lazy" decoding="async" draggable={false} className="size-full max-w-none" />
              <TextLayer texts={texts} scale={s} perMm={pic && size ? pxPerMm({ width: pic.width, layout: half ? "spread" : "single" }, size) : null} slots={slots} rtl={rtl} styles={styles} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

/** The book as it will be read: two pages side by side on a wide screen, one on a phone. Right-to-left books open from the right. */
export function PageFlipper({ preview, loading, title, onClose, slots: given }: { preview: BookPreview | undefined; loading: boolean; title: string; onClose: () => void; slots?: Record<string, SlotValue> }) {
  const book = useRef<FlipApi | null>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState({ w: 1200, h: 800 });
  const rtl = preview?.readingDirection === "rtl";
  // The book pages in reading order: spreads become two facing pages split at the fold. A right-to-left book
  // gets a blank last page when needed so it opens on page 1, then it is a left-to-right book read backwards.
  const pages = useMemo(() => {
    if (!preview) return [];
    const byId = new Map(preview.pages.map((p) => [p.id, p]));
    const list = bookPages(preview.pages, rtl).map((b) => {
      const pic = b.pageId ? byId.get(b.pageId) : undefined;
      return { ...b, src: pic ? previewUrl(pic.url, b.half ? 2800 : 1400) : null, pic: pic ? { width: pic.width, height: pic.height } : null };
    });
    if (rtl && list.length % 2) list.push({ number: list.length + 1, pageId: null, half: null, src: null, pic: null });
    return rtl ? list.reverse() : list;
  }, [preview, rtl]);
  // The text reads with the names and genders the screen gives, else each character as drawn.
  const slots = useMemo(() => given ?? drawnSlots(preview?.characters ?? []), [given, preview]);
  const textsOn = useMemo(() => {
    const m = new Map<string, PreviewText[]>();
    for (const t of preview?.texts ?? []) m.set(t.pageId, [...(m.get(t.pageId) ?? []), t]);
    return m;
  }, [preview]);
  // One book page's shape: the story's page size, else the first picture's (half of it for a spread).
  const first = preview?.pages[0];
  const aspect = preview?.pageSize ? preview.pageSize.widthMm / preview.pageSize.heightMm
    : first ? first.width / (first.layout === "spread" ? 2 : 1) / first.height : 1;

  useEffect(() => {
    const fit = () => setBox({ w: window.innerWidth, h: window.innerHeight });
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  const portrait = box.w < 768;
  // One page's size, so a spread (or one page on a phone) fits the screen with room for the controls.
  const pageH = Math.max(200, Math.min(box.h - 150, ((portrait ? box.w - 32 : (box.w - 120) / 2) / aspect)));
  const pageW = Math.round(pageH * aspect);

  const next = useCallback(() => book.current?.pageFlip()?.[rtl ? "flipPrev" : "flipNext"](), [rtl]);
  const prev = useCallback(() => book.current?.pageFlip()?.[rtl ? "flipNext" : "flipPrev"](), [rtl]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") (rtl ? prev : next)();
      if (e.key === "ArrowLeft") (rtl ? next : prev)();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, next, prev, rtl]);

  // What is open: one page on a phone, the two facing pages of a spread otherwise (in reading order).
  const at = (i: number) => pages[Math.min(pages.length - 1, Math.max(0, i))]?.number;
  const pair = portrait ? [at(index)] : [at(index), at(index + 1)].filter((n, k, a) => n !== undefined && a.indexOf(n) === k);
  const open = rtl ? [...pair].reverse() : pair;
  const label = pages.length ? `${open.length > 1 ? `Pages ${open.join("–")}` : `Page ${open[0]}`} · ${pages.length} pages` : "";

  return (
    <motion.div role="dialog" aria-modal="true" aria-label={`Preview of ${title}`} className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("base")}>
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{title}</p>
          <p className="text-xs text-white/60">{preview ? (preview.version ? `Version ${preview.version}` : "Working copy (not published)") : ""}{rtl ? " · reads right to left" : ""}</p>
        </div>
        <span className="text-sm tabular-nums text-white/70" aria-live="polite">{label}</span>
        <IconButton icon={X} label="Close preview" onClick={onClose} className="!text-white hover:!bg-white/15" />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 px-2">
        <IconButton icon={ChevronLeft} label={rtl ? "Next page" : "Previous page"} shortcut="ArrowLeft" onClick={rtl ? next : prev} className="!text-white hover:!bg-white/15" />
        {loading || !preview ? (
          <Loader2 className="size-6 animate-spin text-white/60" aria-label="Loading the pages" />
        ) : !pages.length ? (
          <p className="text-white/70">This story has no pages yet.</p>
        ) : (
          <HTMLFlipBook
            key={`${preview.version}-${portrait}-${pageW}`}
            ref={book}
            width={pageW} height={Math.round(pageH)} size="fixed" minWidth={100} maxWidth={4000} minHeight={100} maxHeight={4000}
            startPage={rtl ? pages.length - 1 : 0} drawShadow flippingTime={600} usePortrait={portrait} startZIndex={0} autoSize
            maxShadowOpacity={0.4} showCover={false} mobileScrollSupport clickEventForward useMouseEvents swipeDistance={30}
            showPageCorners disableFlipByClick={false} className="" style={{}}
            onFlip={(e: { data: number }) => setIndex(e.data)}
          >
            {pages.map((p) => <Page key={p.number} n={p.number} src={p.src} half={p.half} pic={p.pic} pageW={pageW} pageH={Math.round(pageH)} texts={(p.pageId && textsOn.get(p.pageId)) || []} slots={slots} rtl={rtl} styles={preview.styles} size={preview.pageSize} />)}
          </HTMLFlipBook>
        )}
        <IconButton icon={ChevronRight} label={rtl ? "Previous page" : "Next page"} shortcut="ArrowRight" onClick={rtl ? prev : next} className="!text-white hover:!bg-white/15" />
      </div>
      <p className="px-4 py-2 text-center text-xs text-white/60">Drag a corner or use <Kbd>←</Kbd> <Kbd>→</Kbd> to turn pages · <Kbd>Esc</Kbd> to close</p>
    </motion.div>
  );
}
