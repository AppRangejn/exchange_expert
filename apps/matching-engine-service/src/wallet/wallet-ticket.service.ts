import { Injectable, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { logConnection } from '../logging/redis-log';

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
    maxRetriesPerRequest: 1, // fail fast, the page asks again later
    commandTimeout: 2000,
  });

  constructor() {
    logConnection(this.redis, 'wallet tickets');
  }

  async issue(userId: string): Promise<string> {
    const ticket = randomUUID();
    try {
      await this.redis.set(key(ticket), userId, 'EX', TICKET_SECONDS);
    } catch {
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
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
