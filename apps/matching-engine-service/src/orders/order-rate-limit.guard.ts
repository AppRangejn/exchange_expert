import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { isFromOtherEngine } from '../forwarding/owner-forwarder';
import { createRedis } from '../redis/create-redis';
import { positiveInt } from '../config/env';

// A sorted set holds the time of every accepted request of the last 1000 ms.
// The time is taken from Redis: the clocks of two engines can differ. Refused
// requests are not written, so asking again and again does not prolong the block
const TAKE_SCRIPT = `
local time = redis.call('time')
local now = time[1] * 1000000 + time[2] -- microseconds
redis.call('zremrangebyscore', KEYS[1], '-inf', now - 1000000)
if redis.call('zcard', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
redis.call('zadd', KEYS[1], now, ARGV[2])
redis.call('pexpire', KEYS[1], 1000)
return 1`;

// false = the user has done this "limit" times within the last second already.
// Not "in this calendar second": then twice the limit passes on the border
export async function takeSlot(redis: Redis, action: string, userId: string, limit: number) {
  const key = `rate:${action}:${userId}`;
  return (await redis.eval(TAKE_SCRIPT, 1, key, limit, randomUUID())) === 1;
}

export function tooManyRequests(context: ExecutionContext): HttpException {
  context.switchToHttp().getResponse().setHeader('Retry-After', '1');
  return new HttpException('Забагато запитів, спробуйте за секунду', HttpStatus.TOO_MANY_REQUESTS);
}

/**
 * At most ORDER_RATE_LIMIT new orders and ORDER_RATE_LIMIT cancels in any 1000 ms
 * for one user, counted apart: whoever has just sent orders can still cancel
 * them. The counters are in Redis, so both engines share them. Must run after
 * JwtAuthGuard.
 */
@Injectable()
export class OrderRateLimitGuard implements CanActivate, OnApplicationShutdown {
  private readonly limit = positiveInt('ORDER_RATE_LIMIT', 10);
  private readonly redis = createRedis('rate limit', { maxRetriesPerRequest: 1 });

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // already counted by the engine which received it from the user
    if (isFromOtherEngine(req.headers)) return true;

    const action = req.method === 'DELETE' ? 'cancels' : 'orders';
    let allowed: boolean;
    try {
      allowed = await takeSlot(this.redis, action, req.user.userId, this.limit);
    } catch {
      // without the counter the limit cannot be checked: refuse, "try again"
      throw new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще');
    }
    if (!allowed) throw tooManyRequests(context);
    return true;
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}
