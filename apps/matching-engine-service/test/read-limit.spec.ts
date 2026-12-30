import { ExecutionContext, HttpException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AddressInfo, createServer, Socket } from 'net';
import { ReadRateLimitGuard } from '../src/orders/read-rate-limit.guard';

// needs a real Redis: docker compose up -d redis
describe('read rate limit', () => {
  let guard: ReadRateLimitGuard;

  beforeAll(() => {
    process.env.READ_RATE_LIMIT = '3';
    guard = new ReadRateLimitGuard();
    // one second for the whole test, it cannot fail at a boundary
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  });
  afterAll(() => {
    guard.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  const read = async (userId: string) => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { userId }, headers: {} }),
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

  it('refuses the read above the limit, only for that user', async () => {
    const alice = randomUUID();
    const answers: number[] = [];
    for (let i = 0; i < 4; i += 1) answers.push(await read(alice));

    expect(answers).toEqual([200, 200, 200, 429]);
    expect(await read(randomUUID())).toBe(200);
  });

  it('lets reads through when Redis hangs', async () => {
    // accepts the connection and never answers, like a frozen Redis
    const sockets: Socket[] = [];
    const silent = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const { REDIS_HOST, REDIS_PORT } = process.env;
    process.env.REDIS_HOST = '127.0.0.1';
    process.env.REDIS_PORT = String((silent.address() as AddressInfo).port);
    const hung = new ReadRateLimitGuard();
    process.env.REDIS_HOST = REDIS_HOST ?? 'localhost';
    process.env.REDIS_PORT = REDIS_PORT ?? '6379';

    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { userId: 'bob' }, headers: {} }) }),
    } as unknown as ExecutionContext;
    await expect(hung.canActivate(context)).resolves.toBe(true);

    hung.onApplicationShutdown();
    sockets.forEach((socket) => socket.destroy());
    silent.close();
  });
});
