import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { Server } from 'socket.io';
import type { BookState, Trade } from '@/lib/orderbook/types';

// Speaks to the page like the engine does, but the test decides what gets lost.
// The websocket itself is real
export class TestServer {
  books: Record<string, BookState> = {};
  trades: Trade[] = [];
  // instruments the page asked for, in the order of the requests
  asked: string[] = [];
  silent = false;
  private port = 0;
  private io = new Server();

  async start(): Promise<void> {
    const http = createServer();
    this.io = new Server(http, { cors: { origin: '*' } });
    this.io.on('connection', (client) => {
      client.on('subscribe', (instrument: string) => {
        this.asked.push(instrument);
        if (this.silent) return;
        client.emit('trades', this.trades);
        client.emit('snapshot', this.books[instrument]);
      });
    });
    // the first time any free port, after a restart the same one
    await new Promise<void>((resolve) => http.listen(this.port, '127.0.0.1', resolve));
    this.port = (http.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    await this.io.close();
  }

  // breaks the connections without a goodbye, the server itself keeps working
  cut(): void {
    for (const client of this.io.sockets.sockets.values()) client.conn.close();
  }

  send(event: 'delta' | 'head' | 'book', data: unknown): void {
    this.io.emit(event, data);
  }

  get connections(): number {
    return this.io.sockets.sockets.size;
  }

  get url(): string {
    return `ws://127.0.0.1:${this.port}`;
  }
}
