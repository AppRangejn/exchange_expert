import { NextResponse } from 'next/server';
import { EngineError } from '@/lib/server/engine-fetch';

// the browser gets the real status of the engine; 500 is a bug in the site itself
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof EngineError) {
    const headers = err.retryAfter ? { 'Retry-After': err.retryAfter } : undefined;
    return NextResponse.json({ error: err.message }, { status: err.status, headers });
  }
  // The text of a bug is for us: it says how the site works inside, and the user
  // cannot do anything with it
  logError(err);
  return NextResponse.json({ error: 'Внутрішня помилка сайту' }, { status: 500 });
}

// one JSON object per line, with the same names as in the logs of the engines
function logError(err: unknown): void {
  const { message, stack } = err instanceof Error ? err : new Error(String(err));
  const time = new Date().toISOString();
  console.error(JSON.stringify({ time, level: 'error', service: 'frontend', message, stack }));
}
