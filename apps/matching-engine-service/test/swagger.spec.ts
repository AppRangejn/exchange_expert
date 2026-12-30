import { Test } from '@nestjs/testing';
import { AuthController } from '../src/auth/auth.controller';
import { AuthLimitService } from '../src/auth/auth-limit.service';
import { AuthService } from '../src/auth/auth.service';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { OrderRateLimitGuard } from '../src/orders/order-rate-limit.guard';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';
import { ReadRateLimitGuard } from '../src/orders/read-rate-limit.guard';
import { buildDocument } from '../src/swagger';

describe('API description', () => {
  it('lists the routes, the order fields and which routes need a token', async () => {
    // only the routes are read, so the services can be empty
    const module = await Test.createTestingModule({
      controllers: [AuthController, OrdersController],
      providers: [
        { provide: AuthService, useValue: {} },
        { provide: AuthLimitService, useValue: {} },
        { provide: OrdersService, useValue: {} },
        { provide: BookFeedService, useValue: {} },
      ],
    })
      .overrideGuard(OrderRateLimitGuard)
      .useValue({})
      .overrideGuard(ReadRateLimitGuard)
      .useValue({})
      .compile();
    const app = module.createNestApplication();
    const document = buildDocument(app);

    expect(Object.keys(document.paths).sort()).toEqual([
      '/auth/login',
      '/auth/logout',
      '/auth/refresh',
      '/auth/register',
      '/orders',
      '/orders/book',
      '/orders/{id}',
    ]);
    expect(document.components?.schemas?.SubmitOrderDto).toMatchObject({
      required: ['instrument', 'side', 'price', 'quantity'],
    });
    expect(document.paths['/orders'].post?.security).toEqual([{ bearer: [] }]);
    expect(document.paths['/auth/login'].post?.security).toBeUndefined();
    await app.close();
  });
});
