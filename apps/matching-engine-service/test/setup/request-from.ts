import type { IncomingMessage } from 'http';

// what the server knows about a connection: who is on the other end, and the
// header in which nginx writes the address of the user
export function requestFrom(remoteAddress?: string, forwarded?: string): IncomingMessage {
  const headers = forwarded ? { 'x-forwarded-for': forwarded } : {};
  return { headers, socket: { remoteAddress } } as unknown as IncomingMessage;
}
