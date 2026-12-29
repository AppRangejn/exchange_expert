import { NextRequest, NextResponse } from 'next/server';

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

export const accessTokenOf = (req: NextRequest) => req.cookies.get(ACCESS_COOKIE)?.value;

export const refreshTokenOf = (req: NextRequest) => req.cookies.get(REFRESH_COOKIE)?.value;
