import { CanActivate, ExecutionContext, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { positiveInt } from '../config/env';
import { isFromOtherEngine } from '../forwarding/owner-forwarder';
import { createRedis } from '../redis/create-redis';
import { takeSlot, tooManyRequests } from './order-rate-limit.guard';

/**
 * At most READ_RATE_LIMIT reads in any 1000 ms for one user, own orders, books and
 * wallet together. Must run after JwtAuthGuard.
 */
@Injectable()
export class ReadRateLimitGuard implements CanActivate, OnApplicationShutdown {
  private readonly limit = positiveInt('READ_RATE_LIMIT', 30);
  // a hung Redis does not refuse, so without a time limit reads would hang with it
  private readonly redis = createRedis('read limit', {
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
  });

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // already counted by the engine which received it from the user
    if (isFromOtherEngine(req.headers)) return true;

    // unlike an order, a read changes nothing: without Redis it is let through
    const allowed = await takeSlot(this.redis, 'reads', req.user.userId, this.limit).catch(
      () => true,
    );
    if (!allowed) throw tooManyRequests(context);
    return true;
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }
}
