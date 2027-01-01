import type { IncomingMessage } from 'http';
import proxyAddr from 'proxy-addr';
import { TRUSTED_PROXIES } from './trusted-proxies';

const isTrusted = proxyAddr.compile(TRUSTED_PROXIES);

// The address of the user behind nginx, by the same rule as @Ip() in the
// controllers: Express uses this library too, but it does not see websockets.
// undefined = the connection is closed already
export function userAddress(req: IncomingMessage): string | undefined {
  return proxyAddr(req, isTrusted);
}
