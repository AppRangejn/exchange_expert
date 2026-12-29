import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/server/engine-fetch';
import { errorResponse } from '@/lib/server/error-response';
import {
  accessTokenOf,
  clearSession,
  refreshTokenOf,
  setSession,
  Tokens,
} from '@/lib/server/session-cookies';

// a refresh token works only once, but several requests can arrive with the
// same old cookie (polling, a second tab): they share one refresh. Kept on
// globalThis because every route is bundled separately
const REUSE_MS = 10_000;
const shared = globalThis as typeof globalThis & { refreshes?: Map<string, Promise<Tokens>> };
const refreshes = (shared.refreshes ??= new Map());

function refreshOnce(refreshToken: string): Promise<Tokens> {
  let pending = refreshes.get(refreshToken);
  if (!pending) {
    pending = engineFetch('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }) as Promise<Tokens>;
    refreshes.set(refreshToken, pending);
    const forget = () => refreshes.delete(refreshToken);
    // a success is remembered for late requests, a failure can be retried at once
    pending.then(() => setTimeout(forget, REUSE_MS), forget);
  }
  return pending;
}

/**
 * Calls the engine for the logged in user. If the access token is gone or
 * refused, gets a new pair with the refresh token and calls once more, so the
 * user does not notice anything.
 */
export async function withSession(
  req: NextRequest,
  loginMessage: string,
  call: (authorization: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  const access = accessTokenOf(req);
  const refresh = refreshTokenOf(req);

  if (access) {
    try {
      return await call(`Bearer ${access}`);
    } catch (err) {
      // only 401 is retried: the engine refused before doing anything.
      // After 503 or 504 an order could be placed twice
      if (!(err instanceof EngineError && err.status === 401) || !refresh) return errorResponse(err);
    }
  }
  if (!refresh) {
    return NextResponse.json({ error: loginMessage }, { status: 401 });
  }

  let tokens: Tokens;
  try {
    tokens = await refreshOnce(refresh);
  } catch (err) {
    const res = errorResponse(err);
    // the session is over; if the engine is just unreachable, keep the cookies
    if (res.status === 401) clearSession(res);
    return res;
  }

  let res: NextResponse;
  try {
    res = await call(`Bearer ${tokens.accessToken}`);
  } catch (err) {
    res = errorResponse(err);
  }
  // also after an error: the old refresh token does not work any more
  setSession(res, tokens);
  return res;
}
