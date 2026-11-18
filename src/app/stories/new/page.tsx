"use client";

import { Wizard } from "@/components/wizard/Wizard";

/** The Create Story wizard's first step: the story exists once it has a name. */
export default function NewStoryPage() {
  return <Wizard storyId={null} stepId="name" />;
}
