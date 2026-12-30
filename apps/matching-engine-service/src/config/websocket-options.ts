import type { IncomingMessage } from 'http';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

// "http://localhost:3000" and "localhost:3000" -> "localhost", nonsense -> null
function hostname(address: string): string | null {
  try {
    const name = new URL(address.includes('://') ? address : `http://${address}`).hostname;
    return LOCAL.includes(name) ? 'localhost' : name; // names of one computer
  } catch {
    return null;
  }
}

/**
 * May this page open a websocket? The browser itself writes the address of the
 * page into Origin. The website is on the same host as this server, only the
 * port differs. For another domain set WEBSITE_ORIGINS. A program which is not
 * a browser sends no Origin, and this rule is not about it.
 */
export function isOurWebsite({ origin, host }: IncomingMessage['headers']): boolean {
  if (!origin) return true;
  const allowed = (process.env.WEBSITE_ORIGINS ?? '').split(',').map((item) => item.trim());
  if (allowed.includes(origin)) return true;
  const page = hostname(origin);
  return page !== null && page === hostname(host ?? '');
}

// Used by both gateways: they share one socket.io server, and Nest takes the
// settings of the gateway which starts first.
//
// A hung server does not close its connections. The page notices it only when
// no ping comes for pingInterval + pingTimeout, and until then it shows an old
// book as "live". The default is 45 s, here it is 10 s
export const WEBSOCKET_OPTIONS = {
  allowRequest: (
    req: IncomingMessage,
    answer: (err: string | null | undefined, allowed: boolean) => void,
  ) => answer(null, isOurWebsite(req.headers)),
  // no long polling: nginx limits the number of open connections, and a polling
  // client does not keep one. The website uses only websocket
  transports: ['websocket' as const],
  // clients send only a name of an instrument or a ticket, the default is 1 MB
  maxHttpBufferSize: 4096,
  pingInterval: 5000,
  pingTimeout: 5000,
};
