import { ExecutionContext, HttpException } from '@nestjs/common';
import { AddressInfo, createServer, Server, Socket } from 'net';
import { AuthLimitService } from '../src/auth/auth-limit.service';
import { OrderRateLimitGuard } from '../src/orders/order-rate-limit.guard';

// A frozen Redis takes the connection and the commands, but never answers
describe('a Redis which does not answer', () => {
  const sockets = new Set<Socket>();
  const portBefore = process.env.REDIS_PORT;
  let frozen: Server;

  beforeAll(async () => {
    frozen = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => frozen.listen(0, resolve));
    process.env.REDIS_PORT = String((frozen.address() as AddressInfo).port);
  });
  afterAll(() => {
    if (portBefore === undefined) delete process.env.REDIS_PORT;
    else process.env.REDIS_PORT = portBefore;
    sockets.forEach((socket) => socket.destroy());
    frozen.close();
  });

  const statusOf = (work: Promise<unknown>) =>
    work.then(
      () => 200,
      (err: HttpException) => err.getStatus(),
    );

  // without a limit the order waited, the user saw "no answer", and it was
  // saved after Redis came back
  it('refuses an order soon', async () => {
    const guard = new OrderRateLimitGuard();
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { userId: 'alice' }, headers: {}, method: 'POST' }),
      }),
    } as unknown as ExecutionContext;

    expect(await statusOf(guard.canActivate(context))).toBe(503);
    guard.onApplicationShutdown();
  }, 3_000);

  it('refuses a login soon, the password is not checked', async () => {
    const limit = new AuthLimitService();
    const check = jest.fn();

    expect(await statusOf(limit.login('alice@example.com', '10.0.0.1', check))).toBe(503);
    expect(check).not.toHaveBeenCalled();
    limit.onApplicationShutdown();
  }, 3_000);
});
