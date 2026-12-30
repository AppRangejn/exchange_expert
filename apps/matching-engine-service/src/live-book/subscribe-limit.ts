import { Socket } from 'socket.io';

// subscribing to a book or a wallet costs a query to the database or to Redis, so
// one connection can do it only so often. The website asks once, and for a book
// every 2 s while unanswered
const SUBSCRIBE_LIMIT = 20;
const SUBSCRIBE_WINDOW_MS = 10_000;

interface SubscribeCount {
  since: number;
  count: number;
}

export class SubscribeLimit {
  // dropped by itself together with the connection
  private readonly subscribes = new WeakMap<Socket, SubscribeCount>();

  // false = this connection has asked too often
  allows(client: Socket): boolean {
    const now = Date.now();
    let window = this.subscribes.get(client);
    if (!window || now - window.since >= SUBSCRIBE_WINDOW_MS) {
      window = { since: now, count: 0 };
      this.subscribes.set(client, window);
    }
    window.count += 1;
    return window.count <= SUBSCRIBE_LIMIT;
  }
}
