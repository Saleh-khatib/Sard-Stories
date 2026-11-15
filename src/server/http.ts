import { NextResponse } from "next/server";
import { ValidationError } from "./scenes";

export function apiError(e: unknown): NextResponse {
  if (e instanceof ValidationError) return NextResponse.json({ error: e.message }, { status: e.status });
  const message = e instanceof Error ? e.message : String(e);
  console.error(message);
  return NextResponse.json({ error: message }, { status: 500 });
}
