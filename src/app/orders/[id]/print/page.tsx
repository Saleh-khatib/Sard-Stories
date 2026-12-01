"use client";

import { use, useEffect, useMemo, useState } from "react";
import { useOrderBook } from "@/components/orders/data";
import { TextLayer, loadFont } from "@/components/stories/text-layer";
import { bookPages, coverPages, regionOf } from "@/stories/book";
import { pxPerMm } from "@/stories/text-style";
import type { PreviewText } from "@/stories/library";

/** CSS pixels per millimetre: the print engine lays out at 96 px to the inch. */
const PX_PER_MM = 96 / 25.4;

/**
 * An order's book laid out for print: every book page at the story's page size, in reading order (front cover,
 * inside pages, back cover), each picture at its full stored resolution and its text set as real type over it.
 * The PDF export prints this page; it marks itself ready (`data-print-ready`) once every picture and font has loaded.
 */
export default function PrintBook({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const book = useOrderBook(id, true);
  const b = book.data;
  const size = b?.pageSize ?? null;
  const rtl = b?.readingDirection === "rtl";

  const sheets = useMemo(() => {
    if (!b) return [];
    const byId = new Map(b.pages.map((p) => [p.id, p]));
    const item = (key: string, pageId: string | null, half: "left" | "right" | null) => {
      const pic = pageId ? byId.get(pageId) ?? null : null;
      return { key, pic, region: pic ? regionOf(pic, b.pageSize, half) : { x0: 0, x1: 1 } };
    };
    const inside = bookPages(b.pages, rtl).map((p) => item(`p${p.number}`, p.pageId, p.half));
    const [front, back] = coverPages(b.pages, b.coverFront).map((c) => item(c.side, c.pageId, c.half));
    return front && back ? [front, ...inside, back] : inside;
  }, [b, rtl]);
  const textsOn = useMemo(() => {
    const m = new Map<string, PreviewText[]>();
    for (const t of b?.texts ?? []) m.set(t.pageId, [...(m.get(t.pageId) ?? []), t]);
    return m;
  }, [b]);

  // Ready once the story's fonts and every picture have loaded (and the text has been set again in the real fonts).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!b || !sheets.length) return;
    let live = true;
    void (async () => {
      await Promise.all(b.styles.map((s) => s.font).filter((f): f is string => !!f).map(loadFont));
      await document.fonts.ready;
      // The text is set again in the real fonts, then each glow picture is drawn from it (up to 10 s).
      for (let i = 0; i < 100 && document.querySelector("[data-glow='pending']"); i++) await new Promise((r) => setTimeout(r, 100));
      await Promise.all([...document.images].map((img) => img.decode().catch(() => undefined)));
      await new Promise((r) => setTimeout(r, 500));
      if (live) setReady(!document.querySelector("[data-glow='pending']") && [...document.images].every((img) => img.complete && img.naturalWidth > 0));
    })();
    return () => { live = false; };
  }, [b, sheets]);

  if (book.isError) return <p className="p-6">Could not load this order&apos;s book.</p>;
  if (!b) return <p className="p-6">Loading the book…</p>;
  if (!size) return <p className="p-6">This story has no page size, so it cannot be laid out for print.</p>;

  const pageW = size.widthMm * PX_PER_MM, pageH = size.heightMm * PX_PER_MM;
  return (
    <div data-print-ready={ready ? "1" : undefined} className="bg-white">
      <style>{`@page { size: ${size.widthMm}mm ${size.heightMm}mm; margin: 0 } html, body { margin: 0; padding: 0; background: #fff }`}</style>
      {sheets.map(({ key, pic, region }, i) => {
        const sheetW = pageW / Math.max(0.01, region.x1 - region.x0);
        const s = pic ? Math.min(sheetW / pic.width, pageH / pic.height) : 0;
        const dw = pic ? pic.width * s : sheetW, dh = pic ? pic.height * s : pageH;
        return (
          <section key={key} className="relative overflow-hidden bg-white" style={{ width: `${size.widthMm}mm`, height: `${size.heightMm}mm`, breakAfter: i < sheets.length - 1 ? "page" : "auto" }}>
            {pic && (
              <div className="absolute top-0" style={{ left: -region.x0 * sheetW, width: sheetW, height: pageH }}>
                <div className="absolute text-black" style={{ left: (sheetW - dw) / 2, top: (pageH - dh) / 2, width: dw, height: dh }}>
                  <img src={pic.url} alt="" decoding="sync" loading="eager" className="block size-full max-w-none" />
                  <TextLayer texts={textsOn.get(pic.id) ?? []} scale={s} perMm={pxPerMm(pic, size)} slots={b.slots} rtl={rtl} styles={b.styles} pictureGlow />
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
