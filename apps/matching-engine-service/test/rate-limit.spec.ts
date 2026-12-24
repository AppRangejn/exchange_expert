import { ExecutionContext, HttpException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { OrderRateLimitGuard } from '../src/orders/order-rate-limit.guard';

// needs a real Redis: docker compose up -d redis
describe('order rate limit', () => {
  let guard: OrderRateLimitGuard;
  let now: number;

  beforeAll(async () => {
    process.env.ORDER_RATE_LIMIT = '3';
    process.env.FORWARD_SECRET = 'test-secret';
    guard = new OrderRateLimitGuard();
  });
  afterAll(() => {
    guard.onApplicationShutdown();
    jest.restoreAllMocks();
  });
  // the test controls the clock, so it cannot fail at a second boundary
  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  const send = async (userId: string, headers: Record<string, string> = {}, method = 'POST') => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { userId }, headers, method }),
        getResponse: () => ({ setHeader: jest.fn() }),
      }),
    } as unknown as ExecutionContext;
    try {
      await guard.canActivate(context);
      return 200;
    } catch (err) {
      return (err as HttpException).getStatus();
    }
  };
  const sendTimes = async (n: number, userId: string, headers?: Record<string, string>) => {
    const answers: number[] = [];
    for (let i = 0; i < n; i += 1) answers.push(await send(userId, headers));
    return answers;
  };

  it('refuses the order above the limit, only for that user', async () => {
    const alice = randomUUID();

    expect(await sendTimes(4, alice)).toEqual([200, 200, 200, 429]);
    expect(await send(randomUUID())).toBe(200);
  });

  it('limits cancels too, counted apart from new orders', async () => {
    const alice = randomUUID();
    await sendTimes(4, alice);

    const cancels: number[] = [];
    for (let i = 0; i < 4; i += 1) cancels.push(await send(alice, {}, 'DELETE'));

    expect(cancels).toEqual([200, 200, 200, 429]);
  });

  it('allows again in the next second', async () => {
    const alice = randomUUID();
    await sendTimes(4, alice);
    now += 1000;

    expect(await send(alice)).toBe(200);
  });

  it('does not count a request forwarded by another engine', async () => {
    const answers = await sendTimes(5, randomUUID(), { 'x-engine-forwarded': 'test-secret' });

    expect(answers).toEqual([200, 200, 200, 200, 200]);
  });

  it('cannot be skipped with a made up header', async () => {
    const answers = await sendTimes(4, randomUUID(), { 'x-engine-forwarded': '1' });

    expect(answers[3]).toBe(429);
  });
});
