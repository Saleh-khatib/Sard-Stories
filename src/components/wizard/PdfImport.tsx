"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CheckCircle2, FileText, Type, Upload } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { notice } from "@/lib/motion";
import type { PdfImportReport } from "@/stories/import-pdf";
import { api } from "../cast/data";
import { Button, Check, ProgressBar, cn } from "../ui";

type ImportJob = { id: string; kind: string; state: "running" | "done" | "error"; done: number; total: number; label: string; result: PdfImportReport | null; error: string | null };

const why = { "under-art": "under the art", invisible: "not visible", "off-sheet": "off the page", duplicate: "a copy" } as const;
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n > 100 * 1024 * 1024 ? 0 : 1)} MB`;

/**
 * Import a designer's PDF (Canva: Download, PDF Print, Flatten PDF off). With no pictures yet, each PDF page
 * becomes a picture without its text; with pictures, they stay and the PDF's text goes onto them page for page.
 * Either way each text box comes in with its words, font, size, colour, alignment and glow, where the designer
 * put it. Runs in the background; the report says what came in and what needs a person.
 */
export function PdfImport({ storyId, pictures, texts, onDone }: { storyId: string; pictures: number; texts: number; onDone: () => void }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [replace, setReplace] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Fixed once an import starts: the import adds pictures, and the card still describes the import it ran.
  const [ran, setRan] = useState<"keep" | "pdf" | null>(null);
  const art = ran ?? (pictures ? "keep" : "pdf");

  const job = useQuery({
    queryKey: ["import-job", jobId],
    queryFn: () => api<{ job: ImportJob }>(`/api/jobs/${jobId}`).then((r) => r.job),
    enabled: !!jobId,
    refetchInterval: (q) => (q.state.data?.state === "done" || q.state.data?.state === "error" ? false : 1000),
  });
  const start = useMutation({
    mutationFn: (f: File) => api<{ job: ImportJob }>(`/api/stories/${storyId}/import-pdf?art=${art}${replace ? "&replace=1" : ""}`, { method: "POST", headers: { "content-type": "application/pdf" }, body: f }).then((r) => r.job),
    onSuccess: (j) => { setRan(art); setJobId(j.id); qc.setQueryData(["import-job", j.id], j); },
    onError: (e) => setErr(e instanceof Error ? e.message : String(e)),
  });
  const j = job.data;
  const finished = j?.state === "done" || j?.state === "error";
  // The story changed under the step: refresh it once the import ends.
  const ended = finished ? j?.id : null;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (ended) done.current(); }, [ended]);

  const choose = (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) { setErr("Choose a PDF file."); return; }
    setFile(f);
  };
  const reset = () => { setFile(null); setJobId(null); setRan(null); setReplace(false); setErr(null); };

  return (
    <section aria-labelledby="pdf-import" className="grid gap-3 rounded-2xl border border-line p-4">
      <div className="flex flex-wrap items-start gap-3">
        <FileText className="mt-0.5 size-5 shrink-0 text-mute" aria-hidden />
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="pdf-import" className="text-sm font-medium">Import a designer’s PDF</h2>
          <p className="text-sm text-mute">
            {art === "pdf" ? "Each PDF page becomes a picture without its text, and the text comes in with its font, size, colour and glow, where the designer put it." : `The story’s ${pictures} pictures stay; the PDF’s text goes onto them page for page, with its font, size, colour and glow.`}
            {" "}From Canva: Download, PDF Print, Flatten PDF off.
          </p>
        </div>
        {!file && !jobId && <Button variant="secondary" icon={Upload} onClick={() => input.current?.click()}>Choose a PDF</Button>}
        <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
      </div>

      {file && !jobId && (
        <div className="grid gap-3 border-t border-line pt-3">
          <p className="text-sm"><span className="font-medium">{file.name}</span> <span className="font-mono text-xs text-mute">{mb(file.size)}</span></p>
          {texts > 0 && (
            <div className="grid gap-1.5">
              <p className="text-sm text-mute">This story has {texts} {texts === 1 ? "text" : "texts"} already. The PDF’s text replaces them.</p>
              <span><Check label={`Replace the ${texts} ${texts === 1 ? "text" : "texts"}`} checked={replace} onChange={() => setReplace((v) => !v)} /></span>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button icon={Upload} loading={start.isPending} disabled={texts > 0 && !replace} onClick={() => start.mutate(file)}>Import</Button>
            <Button variant="ghost" onClick={reset}>Cancel</Button>
          </div>
        </div>
      )}

      {jobId && j?.state === "running" && (
        <div className="grid gap-2 border-t border-line pt-3" role="status" aria-live="polite">
          <ProgressBar value={j.total ? (100 * j.done) / j.total : 2} />
          <p className="text-sm text-mute">{j.label}{j.total ? ` · ${Math.round((100 * j.done) / j.total)}%` : ""}</p>
        </div>
      )}

      <AnimatePresence initial={false}>
        {err && <motion.p key="err" variants={notice} initial="hidden" animate="show" exit="exit" role="alert" className="flex items-start gap-1.5 text-sm font-medium text-bad"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{err}</motion.p>}
        {j?.state === "error" && (
          <motion.div key="jerr" variants={notice} initial="hidden" animate="show" exit="exit" className="grid gap-2 border-t border-line pt-3">
            <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-bad"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{j.error}</p>
            <span><Button variant="ghost" size="sm" onClick={reset}>Choose another PDF</Button></span>
          </motion.div>
        )}
        {j?.state === "done" && j.result && <motion.div key="rep" variants={notice} initial="hidden" animate="show" exit="exit"><Report r={j.result} onClose={reset} /></motion.div>}
      </AnimatePresence>
    </section>
  );
}

function Line({ tone, icon: Icon, children }: { tone: "ok" | "warn" | "mute"; icon: typeof CheckCircle2; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 py-2 text-sm">
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-mute")} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

function Report({ r, onClose }: { r: PdfImportReport; onClose: () => void }) {
  const missing = r.fonts.filter((f) => !f.uploaded);
  return (
    <div className="grid gap-2 border-t border-line pt-3">
      <ul className="divide-y divide-line">
        <Line tone="ok" icon={CheckCircle2}>
          {r.pictures === "added" ? `${r.sheets} pages became pictures` : `Text placed on the story’s ${r.sheets} pictures`}, with {r.texts} texts{r.effects ? `, ${r.effects} of them with a glow read from the PDF` : ""}.
          {r.pageSize.set && <> The book is <span className="font-mono">{r.pageSize.widthMm} × {r.pageSize.heightMm} mm</span> a page, from the PDF.</>}
        </Line>
        {r.cover && <Line tone="mute" icon={BookOpen}>Picture 1 is the cover, its front on the {r.cover.front} (the title is there). Change it above if that is wrong.</Line>}
        {missing.length > 0 && (
          <Line tone="warn" icon={Type}>
            Upload {missing.length === 1 ? "this font" : "these fonts"} in <a className="font-medium underline underline-offset-2" href="/settings?tab=text">Settings, Text styles</a>; until then {missing.length === 1 ? "its" : "their"} texts are set in the app’s sans and not checked against their boxes:
            <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">{missing.map((f) => <span key={f.name} className="font-mono text-xs">{f.name} <span className="text-mute">({f.texts})</span></span>)}</span>
          </Line>
        )}
        {r.lowDpi && (
          <Line tone="warn" icon={AlertTriangle}>
            The art is <span className="font-mono">{r.lowDpi.dpi} dpi</span> at print size on {r.lowDpi.pages.length === r.sheets ? "every page" : `${r.lowDpi.pages.length} pages`}; print needs more. Ask the designer to place the full-resolution pictures, or replace the pictures here.
          </Line>
        )}
        {r.stretched.length > 0 && <Line tone="mute" icon={AlertTriangle}>On {r.stretched.length} {r.stretched.length === 1 ? "page" : "pages"} the designer stretched the picture out of its shape; it is drawn as the PDF shows it.</Line>}
        {r.dropped.length > 0 && (
          <Line tone="mute" icon={FileText}>
            <details>
              <summary className="cursor-pointer">Left out {r.dropped.length} {r.dropped.length === 1 ? "text" : "texts"} a reader cannot see</summary>
              <ul className="mt-1 grid gap-1 text-mute">{r.dropped.map((d, i) => <li key={i}>Page {d.page}: “{d.text.slice(0, 60)}” ({why[d.why]})</li>)}</ul>
            </details>
          </Line>
        )}
        {r.notes.length > 0 && (
          <Line tone="mute" icon={FileText}>
            <details>
              <summary className="cursor-pointer">{r.notes.length} {r.notes.length === 1 ? "note" : "notes"} to check</summary>
              <ul className="mt-1 grid gap-1 text-mute">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </details>
          </Line>
        )}
      </ul>
      <p className="text-sm text-mute">Next: in Story text, turn the characters’ names into variables.</p>
      <span><Button variant="ghost" size="sm" onClick={onClose}>Done</Button></span>
    </div>
  );
}
