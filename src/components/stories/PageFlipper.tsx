"use client";

import { ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { motion } from "motion/react";
import dynamic from "next/dynamic";
import { createContext, forwardRef, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { tween } from "@/lib/motion";
import { previewUrl } from "../scenes/data";
import { bookPages, coverPages, regionOf, type Layout, type PageSize } from "@/stories/book";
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

/**
 * The page the book is open at. Pages read it from context: the flip book is given its pages once (it rebuilds all
 * of them whenever its children change), so a page turn must not re-create them.
 */
const OpenAt = createContext(0);
/** How many pages either side of the open one load their picture. Pages further away load as the reader gets near. */
const LOAD_AROUND = 6;
const NO_STYLE = {};

type Pic = { width: number; height: number; layout: Layout };
type PageProps = {
  /** This page's place in the book, to load its picture only when the reader is near it. */
  i: number;
  src: string | null; label: string; pic: Pic | null;
  /** The part of the picture this page shows, as fractions of its width. */
  region: { x0: number; x1: number };
  pageW: number; pageH: number; texts: PreviewText[]; slots: Record<string, SlotValue>; rtl: boolean;
  styles: TextStyle[] | undefined; size: PageSize | null;
};

/**
 * A page picture that tries again when a load fails (a busy server can drop one of the many large pages a book
 * asks for at once), so a page never stays blank. Gives up after a few tries.
 */
function RetryImg({ src, alt, urgent }: { src: string; alt: string; urgent: boolean }) {
  const [tries, setTries] = useState(0);
  useEffect(() => setTries(0), [src]);
  const url = tries === 0 ? src : `${src}${src.includes("?") ? "&" : "?"}retry=${tries}`;
  return (
    <img
      src={url} alt={alt} loading="lazy" decoding="async" fetchPriority={urgent ? "high" : "low"} draggable={false} className="size-full max-w-none"
      onError={() => { if (tries < 4) setTimeout(() => setTries((t) => t + 1), 800 * (tries + 1)); }}
    />
  );
}

/**
 * One book page: a whole single picture, half of a spread, or one side of the cover. The picture is drawn as wide
 * as its region needs to fill the page and shifted, keeping its shape, centred; its text is drawn over it at the
 * same scale.
 */
const Page = forwardRef<HTMLDivElement, PageProps>(function Page({ i, src, label, pic, region, pageW, pageH, texts, slots, rtl, styles, size }, ref) {
  // Load once the reader is within a few pages, then keep it: turning back never reloads a page.
  const at = useContext(OpenAt);
  const near = Math.abs(i - at) <= LOAD_AROUND;
  const [seen, setSeen] = useState(near);
  useEffect(() => { if (near) setSeen(true); }, [near]);
  const sheetW = pageW / Math.max(0.01, region.x1 - region.x0);
  const s = pic ? Math.min(sheetW / pic.width, pageH / pic.height) : 0;
  const dw = pic ? pic.width * s : sheetW, dh = pic ? pic.height * s : pageH;
  return (
    <div ref={ref} className="overflow-hidden bg-white">
      {src && (seen || near) && (
        <div className="relative size-full overflow-hidden">
          <div className="absolute top-0" style={{ left: -region.x0 * sheetW, width: sheetW, height: pageH }}>
            <div className="absolute text-black" style={{ left: (sheetW - dw) / 2, top: (pageH - dh) / 2, width: dw, height: dh }}>
              <RetryImg src={src} alt={label} urgent={Math.abs(i - at) <= 1} />
              <TextLayer texts={texts} scale={s} perMm={pic && size ? pxPerMm(pic, size) : null} slots={slots} rtl={rtl} styles={styles} />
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
  // The book pages in reading order: spreads become two facing pages split at the fold. With a cover the book
  // opens on the front cover alone and closes on the back cover alone, the inside padded to whole openings. A
  // right-to-left book gets a blank page when needed so it opens on page 1, then it is a left-to-right book read
  // backwards.
  const hasCover = !!preview?.pages.some((p) => p.layout === "cover");
  const pages = useMemo(() => {
    if (!preview) return [];
    const byId = new Map(preview.pages.map((p) => [p.id, p]));
    const item = (key: string, label: string, pageId: string | null, half: "left" | "right" | null) => {
      const pic = pageId ? byId.get(pageId) : undefined;
      return { key, label, pageId, src: pic ? previewUrl(pic.url, half ? 2800 : 1400) : null, pic: pic ? { width: pic.width, height: pic.height, layout: pic.layout } : null, region: pic ? regionOf(pic, preview.pageSize, half) : { x0: 0, x1: 1 } };
    };
    const inside = bookPages(preview.pages, rtl).map((b) => item(`p${b.number}`, `Page ${b.number}`, b.pageId, b.half));
    if (inside.length % 2) inside.push(item("blank", "Blank page", null, null));
    const [front, back] = coverPages(preview.pages, preview.coverFront).map((c) => item(c.side, c.side === "front" ? "Front cover" : "Back cover", c.pageId, c.half));
    const list = front && back ? [front, ...inside, back] : inside;
    return rtl ? list.reverse() : list;
  }, [preview, rtl]);
  // The text reads with the names and genders the screen gives, else each character as drawn.
  const slots = useMemo(() => given ?? drawnSlots(preview?.characters ?? []), [given, preview]);
  const textsOn = useMemo(() => {
    const m = new Map<string, PreviewText[]>();
    for (const t of preview?.texts ?? []) m.set(t.pageId, [...(m.get(t.pageId) ?? []), t]);
    return m;
  }, [preview]);
  // One book page's shape: the story's page size, else the first inside picture's (half of it for a spread).
  const first = preview?.pages.find((p) => p.layout !== "cover") ?? preview?.pages[0];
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

  // A right-to-left book opens at its last page in flip order.
  useEffect(() => setIndex(rtl ? Math.max(0, pages.length - 1) : 0), [rtl, pages.length]);
  const onFlip = useCallback((e: { data: number }) => setIndex(e.data), []);
  const H = Math.round(pageH);
  const sheets = useMemo(
    () => pages.map((p, i) => <Page key={p.key} i={i} label={p.label} src={p.src} region={p.region} pic={p.pic} pageW={pageW} pageH={H} texts={(p.pageId && textsOn.get(p.pageId)) || []} slots={slots} rtl={rtl} styles={preview?.styles} size={preview?.pageSize ?? null} />),
    [pages, pageW, H, textsOn, slots, rtl, preview],
  );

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
  // With a cover the first and last pages stand alone, so openings start one page later.
  const at = (i: number) => pages[Math.min(pages.length - 1, Math.max(0, i))]?.label;
  const alone = portrait || (hasCover && (index === 0 || index === pages.length - 1));
  const pair = alone ? [at(index)] : [at(index), at(index + 1)].filter((n, k, a) => n !== undefined && a.indexOf(n) === k);
  const open = rtl ? [...pair].reverse() : pair;
  const numbered = pages.filter((p) => p.key.startsWith("p")).length;
  const label = pages.length ? `${open.join(" · ")} · ${numbered} pages${hasCover ? " and the cover" : ""}` : "";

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
          <OpenAt.Provider value={index}>
          <HTMLFlipBook
            key={`${preview.version}-${portrait}-${pageW}`}
            ref={book}
            width={pageW} height={Math.round(pageH)} size="fixed" minWidth={100} maxWidth={4000} minHeight={100} maxHeight={4000}
            startPage={rtl ? pages.length - 1 : 0} drawShadow flippingTime={600} usePortrait={portrait} startZIndex={0} autoSize
            maxShadowOpacity={0.4} showCover={hasCover} mobileScrollSupport clickEventForward useMouseEvents swipeDistance={30}
            showPageCorners disableFlipByClick={false} className="" style={NO_STYLE}
            onFlip={onFlip}
          >
            {sheets}
          </HTMLFlipBook>
          </OpenAt.Provider>
        )}
        <IconButton icon={ChevronRight} label={rtl ? "Previous page" : "Next page"} shortcut="ArrowRight" onClick={rtl ? prev : next} className="!text-white hover:!bg-white/15" />
      </div>
      <p className="px-4 py-2 text-center text-xs text-white/60">Drag a corner or use <Kbd>←</Kbd> <Kbd>→</Kbd> to turn pages · <Kbd>Esc</Kbd> to close</p>
    </motion.div>
  );
}
