import { NextRequest, NextResponse } from 'next/server';
import { WS_URL } from '@/lib/ws-url';

// socket.io also takes an http address, but connects to ws
const WEBSOCKET = new URL(WS_URL).origin.replace(/^http/, 'ws');
const DEV = process.env.NODE_ENV === 'development';

/**
 * Runs before every page and API route of the website: refuses changes which
 * another site sends in the name of the user, and tells the browser what our
 * pages may do.
 */
export function middleware(req: NextRequest): NextResponse {
  if (!isRead(req.method) && isFromAnotherSite(req)) {
    return NextResponse.json({ error: 'Запит з іншого сайту відхилено' }, { status: 403 });
  }

  // new for every answer: the browser runs only scripts which carry it. Next.js
  // finds it in the header of the request and adds it to its own scripts
  const nonce = btoa(crypto.randomUUID());
  const policy = contentPolicy(nonce);
  const headers = new Headers(req.headers);
  headers.set('Content-Security-Policy', policy);

  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', policy);
  return res;
}

const isRead = (method: string) => ['GET', 'HEAD', 'OPTIONS'].includes(method);

// The browser itself writes the address of the page into Origin, a page cannot
// change it. SameSite cookies are not enough: a hidden form needs none to log
// the user in to the account of somebody else. No Origin = not a browser
function isFromAnotherSite(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== req.headers.get('host');
  } catch {
    return true; // "null", for example from a page which hides its address
  }
}

function contentPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    // strict-dynamic: a script with the nonce may load the other parts of the page
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${DEV ? " 'unsafe-eval'" : ''}`,
    `style-src 'self'${DEV ? " 'unsafe-inline'" : ''}`,
    "img-src 'self'",
    // the page can send data only to the website and to the live book
    `connect-src 'self' ${WEBSOCKET}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'", // nobody can show our page inside theirs
  ].join('; ');
}

// files of the build are the same for everybody
export const config = { matcher: '/((?!_next/static|icon.svg).*)' };
