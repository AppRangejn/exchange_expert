import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/api';
import { SESSION_COOKIE, SESSION_SECONDS, cookieOptions } from '@/lib/session';

// log in or register; the token goes into the cookie, never to the page
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const mode = body?.mode === 'register' ? 'register' : 'login';
  try {
    const tokens = await engineFetch(`/auth/${mode}`, {
      method: 'POST',
      body: JSON.stringify({ email: body?.email, password: body?.password }),
    });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, tokens.accessToken, {
      ...cookieOptions,
      maxAge: SESSION_SECONDS,
    });
    return res;
  } catch (err) {
    const status = err instanceof EngineError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 });
  return res;
}
