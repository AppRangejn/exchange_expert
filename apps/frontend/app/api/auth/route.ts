import { NextRequest, NextResponse } from 'next/server';
import { engineFetch } from '@/lib/server/engine-fetch';
import { errorResponse } from '@/lib/server/error-response';
import { clearSession, refreshTokenOf, setSession } from '@/lib/server/session-cookies';

// log in or register; the tokens go into cookies, never to the page
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const mode = body?.mode === 'register' ? 'register' : 'login';
  // nginx writes the address of the browser here, the engine counts attempts by it
  const address = req.headers.get('x-forwarded-for');
  try {
    const tokens = await engineFetch(`/auth/${mode}`, {
      method: 'POST',
      headers: address ? { 'X-Forwarded-For': address } : {},
      body: JSON.stringify({ email: body?.email, password: body?.password }),
    });
    const res = NextResponse.json({ ok: true });
    setSession(res, tokens);
    return res;
  } catch (err) {
    return errorResponse(err);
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
