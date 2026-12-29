/** @jest-environment node */
import { NextRequest } from 'next/server';
import { WS_URL } from '@/lib/ws-url';
import { middleware } from '../middleware';

const send = (method: string, origin?: string, path = '/api/auth') =>
  middleware(
    new NextRequest(`http://localhost:3000${path}`, {
      method,
      headers: { host: 'localhost:3000', ...(origin ? { origin } : {}) },
    }),
  );

describe('requests from other sites', () => {
  it.each([
    ['http://evil.example', 403],
    ['http://localhost:5999', 403], // the browser would send cookies there
    ['http://localhost:3000.evil.example', 403],
    ['null', 403], // a page which hides its address
    ['http://localhost:3000', 200],
    [undefined, 200], // not a browser
  ])('a change sent by %s: %i', (origin, status) => {
    expect(send('POST', origin).status).toBe(status);
    expect(send('DELETE', origin).status).toBe(status);
  });

  it('a link from another site still opens a page', () => {
    expect(send('GET', 'http://evil.example', '/orderbook').status).toBe(200);
  });
});

describe('rules for the browser', () => {
  const policy = () => send('GET', undefined, '/orders').headers.get('content-security-policy') ?? '';

  it('allow only our scripts, our servers and no frames', () => {
    expect(policy()).toContain("default-src 'none'");
    expect(policy()).toContain(`connect-src 'self' ${new URL(WS_URL).origin};`);
    expect(policy()).toContain("frame-ancestors 'none'");
    expect(policy()).not.toContain('unsafe');
  });

  it('have a new code for scripts in every answer', () => {
    const nonces = [policy(), policy()].map((text) => /'nonce-([^']+)'/.exec(text)?.[1]);
    expect(nonces[0]).toBeTruthy();
    expect(nonces[0]).not.toBe(nonces[1]);
  });
});
