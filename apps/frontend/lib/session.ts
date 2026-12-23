import { NextRequest, NextResponse } from 'next/server';
import { EngineError, engineFetch } from '@/lib/api';

// both tokens live in cookies which page scripts cannot read
const ACCESS_COOKIE = 'session';
const REFRESH_COOKIE = 'refresh';

const cookieOptions = {
  httpOnly: true, // not visible to JavaScript, so XSS cannot steal it
  sameSite: 'strict' as const, // other sites cannot send orders in your name
  // https only; set COOKIE_SECURE=false for local http
  secure: process.env.COOKIE_SECURE !== 'false',
  path: '/',
};

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

// A cookie lives as long as the token inside it, so only the engine decides how
// long. The signature is not checked here: the token has just come from the
// engine, and the engine checks it again on every request
function secondsLeft(token: string): number {
  const payload = token.split('.')[1]; // a token is header.payload.signature
  const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp: number };
  return exp - Math.floor(Date.now() / 1000); // exp is in seconds since 1970
}

export function setSession(res: NextResponse, tokens: Tokens): void {
  res.cookies.set(ACCESS_COOKIE, tokens.accessToken, {
    ...cookieOptions,
    maxAge: secondsLeft(tokens.accessToken),
  });
  res.cookies.set(REFRESH_COOKIE, tokens.refreshToken, {
    ...cookieOptions,
    maxAge: secondsLeft(tokens.refreshToken),
  });
}

export function clearSession(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, '', { ...cookieOptions, maxAge: 0 });
  res.cookies.set(REFRESH_COOKIE, '', { ...cookieOptions, maxAge: 0 });
}

export const refreshTokenOf = (req: NextRequest) => req.cookies.get(REFRESH_COOKIE)?.value;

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

function failure(err: unknown): NextResponse {
  const status = err instanceof EngineError ? err.status : 500;
  return NextResponse.json({ error: (err as Error).message }, { status });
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
  const access = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = refreshTokenOf(req);

  if (access) {
    try {
      return await call(`Bearer ${access}`);
    } catch (err) {
      // only 401 is retried: the engine refused before doing anything.
      // After 503 or 504 an order could be placed twice
      if (!(err instanceof EngineError && err.status === 401) || !refresh) return failure(err);
    }
  }
  if (!refresh) {
    return NextResponse.json({ error: loginMessage }, { status: 401 });
  }

  let tokens: Tokens;
  try {
    tokens = await refreshOnce(refresh);
  } catch (err) {
    const res = failure(err);
    // the session is over; if the engine is just unreachable, keep the cookies
    if (res.status === 401) clearSession(res);
    return res;
  }

  let res: NextResponse;
  try {
    res = await call(`Bearer ${tokens.accessToken}`);
  } catch (err) {
    res = failure(err);
  }
  // also after an error: the old refresh token does not work any more
  setSession(res, tokens);
  return res;
}
