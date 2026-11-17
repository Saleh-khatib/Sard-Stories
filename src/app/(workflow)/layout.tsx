import { Suspense, type ReactNode } from "react";
import { StoryBar } from "@/components/StoryBar";

/** Cast and Scenes share the story bar. It stays mounted between them, so the story and its progress carry over. */
export default function WorkflowLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={<div className="mb-6 h-[4.5rem] border-b border-line" aria-hidden />}>
        <StoryBar />
      </Suspense>
      {children}
    </>
  );
}
