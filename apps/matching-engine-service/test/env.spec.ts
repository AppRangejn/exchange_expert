import { DataSource, Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { RedisLockService } from '../src/locks/redis-lock.service';
import { AddressLimit } from '../src/live-book/address-limit';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { Order } from '../src/database/entities/order.entity';
import { OrderBookService } from '../src/order-book/order-book.service';
import { OrderRateLimitGuard } from '../src/orders/order-rate-limit.guard';
import { OrdersService } from '../src/orders/orders.service';
import { noFundsCheck } from './setup/no-funds-check';

// what Nest creates at startup, so a throw here means "the service does not start"
const start = {
  ORDER_RATE_LIMIT: () => new OrderRateLimitGuard().onApplicationShutdown(),
  MAX_OPEN_ORDERS: () =>
    new OrdersService(
      {} as Repository<Order>,
      new OrderBookService(),
      {} as BookFeedService,
      {} as InstrumentOwnershipService,
      noFundsCheck,
    ),
  SUBSCRIBES_PER_ADDRESS: () => new AddressLimit(),
  OWNER_TTL_MS: () => new InstrumentOwnershipService({} as RedisLockService, {} as DataSource),
};

describe('numbers in the settings', () => {
  describe.each(Object.entries(start))('%s', (name, create) => {
    afterEach(() => delete process.env[name]);

    it.each(['10/s', '', '0', '-5', '1.5'])('does not start with "%s"', (value) => {
      process.env[name] = value;
      expect(create).toThrow(`${name} must be a positive whole number`);
    });

    it('starts with a good value and without one', () => {
      expect(create).not.toThrow();
      process.env[name] = '500';
      expect(create).not.toThrow();
    });
  });
});
