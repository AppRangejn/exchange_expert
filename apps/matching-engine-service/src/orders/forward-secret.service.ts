import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'crypto';
import Redis from 'ioredis';
import { logConnection } from '../logging/redis-log';

const KEY = 'forward-secret';

/**
 * The secret by which one engine knows that a request comes from the other one
 * (see owner-forwarder.ts). With no FORWARD_SECRET in the settings a random one
 * is made: the first engine saves it in Redis, the second one reads it. There is
 * no default value, a public one would let any user skip the rate limit.
 */
@Injectable()
export class ForwardSecretService implements OnModuleInit {
  async onModuleInit() {
    if (process.env.FORWARD_SECRET) return;

    const redis = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
    });
    logConnection(redis, 'forward secret');
    try {
      // NX: written only if nobody did it before, so both engines get one value
      await redis.set(KEY, randomBytes(32).toString('hex'), 'NX');
      process.env.FORWARD_SECRET = (await redis.get(KEY)) ?? '';
    } finally {
      redis.disconnect();
    }
  }
}
