import { positiveInt } from '../config/env';

const WINDOW_MS = 10_000;

/**
 * One address can open many connections, and each has its own SubscribeLimit. A
 * full book can be large, so all connections of one address together can ask for
 * it only so often. Counted in memory: it protects the processor of this
 * instance, and Redis would only make the answer slower.
 */
export class AddressLimit {
  // Many people can share one address (an office), and after a restart of the
  // server all their pages ask at once. nginx lets one address have 200 connections
  private readonly limit = positiveInt('SUBSCRIBES_PER_ADDRESS', 300);
  private readonly counts = new Map<string, number>();
  private since = 0;

  // false = this address has asked too often
  allows(address: string): boolean {
    const now = Date.now();
    // one window for everybody, so old addresses do not stay in memory
    if (now - this.since >= WINDOW_MS) {
      this.since = now;
      this.counts.clear();
    }
    const count = (this.counts.get(address) ?? 0) + 1;
    this.counts.set(address, count);
    return count <= this.limit;
  }
}
