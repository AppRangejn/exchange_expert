import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

/**
 * Розподілене блокування "власник інструмента" на базі Redis.
 *
 * Поки що не підключений до OrdersService.
 */
@Injectable()
export class RedisLockService implements OnModuleDestroy {
  private client: Redis;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
    });
  }

  async acquire(key: string, ownerId: string): Promise<boolean> {
    const result = await this.client.set(key, ownerId, 'NX');
    return result === 'OK';
  }

  async release(key: string, ownerId: string): Promise<void> {
    const current = await this.client.get(key);
    if (current === ownerId) {
      await this.client.del(key);
    }
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
