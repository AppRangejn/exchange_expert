import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';

const TICKET_SECONDS = 30;
const key = (ticket: string) => `ws-ticket:${ticket}`;

/**
 * Page scripts cannot read the login token, so for the websocket the user gets
 * a ticket: random, short lived, works once. Kept in Redis, so any engine
 * instance accepts it.
 */
@Injectable()
export class WalletTicketService implements OnApplicationShutdown {
  private readonly redis = new Redis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
  });

  async issue(userId: string): Promise<string> {
    const ticket = randomUUID();
    await this.redis.set(key(ticket), userId, 'EX', TICKET_SECONDS);
    return ticket;
  }

  // read and delete in one command: a ticket cannot be used twice
  redeem(ticket: string): Promise<string | null> {
    return this.redis.getdel(key(ticket));
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}
