import { createServer } from 'http';
import { AddressInfo } from 'net';
import { Server } from 'socket.io';
import { WebSocket as WebSocketClient } from 'ws';
import { isOurWebsite, WEBSOCKET_OPTIONS } from '../src/config/websocket-options';

describe('who may open a websocket', () => {
  afterEach(() => delete process.env.WEBSITE_ORIGINS);

  it.each([
    ['http://localhost:3000', 'localhost:3001', true],
    ['http://127.0.0.1:3000', 'localhost:3001', true], // the same computer
    ['http://192.168.1.10:3000', '192.168.1.10:3001', true],
    [undefined, 'localhost:3001', true], // not a browser
    ['http://evil.example', 'localhost:3001', false],
    ['http://localhost.evil.example', 'localhost:3001', false],
    ['http://evil.example:3001', '192.168.1.10:3001', false],
    ['null', 'localhost:3001', false], // a page which hides its address
    ['http://evil.example', undefined, false],
  ])('page %s, server %s: %s', (origin, host, allowed) => {
    expect(isOurWebsite({ origin, host })).toBe(allowed);
  });

  it('also a website on another domain, if it is in the settings', () => {
    process.env.WEBSITE_ORIGINS = 'https://a.example, https://b.example';
    const from = (origin: string) => isOurWebsite({ origin, host: 'api.example' });

    expect(from('https://b.example')).toBe(true);
    expect(from('https://b.example.evil')).toBe(false);
    expect(from('')).toBe(true);
  });

  it('the server really uses the rule', async () => {
    const http = createServer();
    const io = new Server(http, WEBSOCKET_OPTIONS);
    await new Promise<void>((resolve) => http.listen(0, resolve));
    const { port } = http.address() as AddressInfo;
    const open = (origin: string) =>
      new Promise((resolve) => {
        const socket = new WebSocketClient(
          `ws://localhost:${port}/socket.io/?EIO=4&transport=websocket`,
          { origin },
        );
        socket.on('message', () => resolve('open'));
        socket.on('error', (err: Error) => resolve(err.message));
      });

    const answers = [await open('http://localhost:3000'), await open('http://evil.example')];
    await io.close();

    expect(answers).toEqual(['open', 'Unexpected server response: 400']);
  });
});
