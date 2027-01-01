import { Socket } from 'socket.io';
import { FindOperator, Repository } from 'typeorm';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { LiveBookGateway } from '../src/live-book/live-book.gateway';
import { PublicTrade } from '../src/order-book/order-book.types';
import { OrdersService } from '../src/orders/orders.service';
import { requestFrom } from './setup/request-from';

interface Query {
  where: { instrument: string; seq: FindOperator<number> };
  take: number;
}

const request = requestFrom('203.0.113.1');

// one viewer watches ABC; "saved" are the trades in the database
async function setup(savedBefore: number[]) {
  const saved = [...savedBefore];
  const find = jest.fn(async ({ where, take }: Query) =>
    saved
      .filter((seq) => seq > where.seq.value)
      .sort((a, b) => b - a)
      .slice(0, take)
      .map((seq) => ({ seq })),
  );
  let announce: (instrument: string, trades: PublicTrade[]) => void = () => undefined;
  const feed = {
    onBook: async () => undefined,
    onTrades: async (listener: typeof announce) => void (announce = listener),
    latest: async () => null,
    latestSeq: async () => null,
  };
  const gateway = new LiveBookGateway(
    { getDepth: async () => ({ seq: 0, bids: [], asks: [] }) } as unknown as OrdersService,
    feed as unknown as BookFeedService,
    { find } as unknown as Repository<TradeRecord>,
  );

  const seen: number[] = []; // everything the viewer got, repeats too
  const emit = (event: string, data: { seq: number } | { seq: number }[]) => {
    if (event === 'trade' || event === 'trades') seen.push(...[data].flat().map(({ seq }) => seq));
  };
  const rooms = new Map([['ABC', 1]]);
  gateway.server = {
    to: () => ({ emit }),
    sockets: { adapter: { rooms } },
  } as unknown as LiveBookGateway['server'];
  await gateway.onModuleInit();
  gateway.onModuleDestroy(); // no timer, the test calls the check itself
  await gateway.subscribe(
    { rooms: new Set(), join: async () => undefined, emit, request } as unknown as Socket,
    'ABC',
  );

  return {
    gateway,
    saved,
    seen,
    find,
    rooms,
    // the owner saves a trade and tells about it, or dies before that
    trade: (seq: number, announced: boolean) => {
      saved.push(seq);
      if (announced) announce('ABC', [{ seq } as PublicTrade]);
    },
    check: async () => {
      await gateway.resendSeqs();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

describe('missed trades', () => {
  it('sends the last trade if nobody announced it', async () => {
    const { seen, trade, check } = await setup([1]);
    trade(2, true);
    trade(3, false);

    await check();
    expect(seen).toEqual([1, 2, 3]);
    await check(); // and only once
    expect(seen).toEqual([1, 2, 3]);
  });

  it('sends a trade missed in the middle', async () => {
    const { seen, trade, check } = await setup([]);
    trade(1, true);
    trade(2, false);
    trade(3, true);

    await check();
    expect([...new Set(seen)].sort()).toEqual([1, 2, 3]);
    const { length } = seen;
    trade(4, true);
    await check(); // nothing is missing any more
    expect(seen.slice(length)).toEqual([4]);
  });

  it('sends no more than the page shows', async () => {
    const { seen, trade, check } = await setup([]);
    for (let seq = 1; seq <= 50; seq += 1) trade(seq, false);

    await check();
    expect(seen).toHaveLength(20);
    expect(seen[0]).toBe(50);
    await check();
    expect(seen).toHaveLength(20);
  });

  it('asks the database once while it does not answer, and goes on later', async () => {
    const { seen, find, trade, check } = await setup([]);
    trade(1, false);
    let fail: (err: Error) => void = () => undefined;
    find.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    find.mockClear();

    await check();
    await check();
    expect(find).toHaveBeenCalledTimes(1);

    fail(new Error('db is down'));
    await check(); // the failed question ends here at the latest
    await check();
    expect(seen).toEqual([1]);
  });

  it('sends the book without the database, and the trades when it is back', async () => {
    const { gateway, seen, find, trade, check } = await setup([1]);
    trade(2, true);
    const emit = jest.fn();
    const viewer = { rooms: new Set(), join: async () => undefined, emit, request } as unknown as Socket;
    find.mockRejectedValueOnce(new Error('db is down'));

    await gateway.subscribe(viewer, 'ABC');
    expect(emit.mock.calls.map(([event]) => event)).toEqual(['snapshot']);

    seen.length = 0;
    await check();
    expect(seen).toEqual([2, 1]); // the whole history, not only what is new
    await check(); // and only once
    expect(seen).toEqual([2, 1]);
  });

  it('does not forget a new viewer while an older question is still open', async () => {
    const { gateway, seen, find, check } = await setup([1]);
    let answer: (trades: { seq: number }[]) => void = () => undefined;
    find.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await check();

    find.mockRejectedValueOnce(new Error('db is down'));
    const viewer = { rooms: new Set(), join: async () => undefined, emit: jest.fn(), request };
    await gateway.subscribe(viewer as unknown as Socket, 'ABC');
    answer([{ seq: 2 }]);
    await new Promise((resolve) => setImmediate(resolve));

    seen.length = 0;
    await check();
    expect(seen).toEqual([1]);
  });

  it('forgets an instrument which nobody watches', async () => {
    const { find, rooms, trade, check } = await setup([]);
    rooms.clear();
    await check();
    rooms.set('ABC', 1);
    trade(1, false);
    find.mockClear();

    await check(); // the next viewer reads the history and starts anew
    expect(find).not.toHaveBeenCalled();
  });
});
