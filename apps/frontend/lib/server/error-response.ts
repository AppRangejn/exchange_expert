import { NextResponse } from 'next/server';
import { EngineError } from '@/lib/server/engine-fetch';

// the browser gets the real status of the engine; 500 is a bug in the site itself
export function errorResponse(err: unknown): NextResponse {
  const { status, retryAfter } =
    err instanceof EngineError ? err : { status: 500, retryAfter: null };
  const headers = retryAfter ? { 'Retry-After': retryAfter } : undefined;
  return NextResponse.json({ error: (err as Error).message }, { status, headers });
}
