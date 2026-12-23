import { Repository } from 'typeorm';
import { BookFeedService } from '../src/orders/book-feed.service';
import { TradeRecord } from '../src/orders/entities/trade.entity';
import { OrdersGateway } from '../src/orders/gateway/orders.gateway';
import { OrdersService } from '../src/orders/orders.service';

const book = (seq: number) => ({ seq, bids: [], asks: [] });

describe('a lost book update', () => {
  it('is repeated to the watchers of the instrument', async () => {
    const emit = jest.fn();
    const feed = { latest: jest.fn(async () => book(7)) };
    const gateway = new OrdersGateway(
      {} as unknown as OrdersService,
      feed as unknown as BookFeedService,
      {} as unknown as Repository<TradeRecord>,
    );
    const to = jest.fn(() => ({ emit }));
    // rooms: an instrument, a socket's own room and a wallet room
    const rooms = new Map([['ABC', 1], ['x1y2z3socketid', 1], ['user:alice', 1]]);
    gateway.server = { to, sockets: { adapter: { rooms } } } as unknown as OrdersGateway['server'];

    await gateway.resendBooks();

    expect(to.mock.calls).toEqual([['ABC']]);
    expect(emit).toHaveBeenCalledWith('book', book(7));
  });

  it('is published again if Redis did not take it', async () => {
    const feed = new BookFeedService();
    const client = (feed as unknown as { client: { eval: (...args: unknown[]) => Promise<number> } }).client;
    const send = jest
      .spyOn(client, 'eval')
      .mockRejectedValueOnce(new Error('Redis is down'))
      .mockResolvedValue(1);

    feed.publish('ABC', book(3));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    feed.onApplicationShutdown();

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][3]).toBe(3); // the same number
  });
});
