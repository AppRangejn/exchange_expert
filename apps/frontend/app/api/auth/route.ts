import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/api';
import { clearSession, refreshTokenOf, setSession } from '@/lib/session';

// log in or register; the tokens go into cookies, never to the page
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const mode = body?.mode === 'register' ? 'register' : 'login';
  try {
    const tokens = await engineFetch(`/auth/${mode}`, {
      method: 'POST',
      body: JSON.stringify({ email: body?.email, password: body?.password }),
    });
    const res = NextResponse.json({ ok: true });
    setSession(res, tokens);
    return res;
  } catch (err) {
    const status = err instanceof EngineError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}

export async function DELETE(req: NextRequest) {
  const refreshToken = refreshTokenOf(req);
  if (refreshToken) {
    // the engine forgets the token; cookies are removed even if it is down
    await engineFetch('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  clearSession(res);
  return res;
}
