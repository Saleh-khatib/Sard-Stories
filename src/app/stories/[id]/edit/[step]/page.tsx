"use client";

import { use } from "react";
import { Wizard } from "@/components/wizard/Wizard";

/** One step of the Create Story wizard for an existing story; the step is in the URL, so Back and links work. */
export default function EditStepPage({ params }: { params: Promise<{ id: string; step: string }> }) {
  const { id, step } = use(params);
  return <Wizard storyId={id} stepId={step} />;
}
