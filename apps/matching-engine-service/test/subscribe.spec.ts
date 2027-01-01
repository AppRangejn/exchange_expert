import type { IncomingMessage } from 'http';
import { Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { LiveBookGateway } from '../src/live-book/live-book.gateway';
import { BookDepth } from '../src/order-book/order-book.types';
import { OrdersService } from '../src/orders/orders.service';
import { requestFrom } from './setup/request-from';

function setup() {
  const find = jest.fn(async () => []);
  const gateway = new LiveBookGateway(
    { getDepth: async () => ({ seq: 0, bids: [], asks: [] }) } as unknown as OrdersService,
    {} as BookFeedService,
    { find } as unknown as Repository<TradeRecord>,
  );
  // a socket is always in the room with its own id
  const rooms = new Set(['aZ_own-socket-id', 'user:1']);
  const client = {
    rooms,
    join: async (room: string) => void rooms.add(room),
    leave: async (room: string) => void rooms.delete(room),
    emit: jest.fn(),
    request: requestFrom('203.0.113.1'),
  } as unknown as Socket;
  return { gateway, client, rooms, find };
}

describe('subscribing to a book', () => {
  it('watches only the last instrument and keeps other rooms', async () => {
    const { gateway, client, rooms } = setup();
    await gateway.subscribe(client, 'AAPL');
    await gateway.subscribe(client, 'TSLA');
    expect([...rooms].sort()).toEqual(['TSLA', 'aZ_own-socket-id', 'user:1']);
  });

  it('stops answering a connection which asks too often, for a while', async () => {
    const { gateway, client, find } = setup();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    for (let i = 0; i < 100; i++) await gateway.subscribe(client, `Q${i}`);
    expect(find).toHaveBeenCalledTimes(20);

    now.mockReturnValue(1_010_000);
    await gateway.subscribe(client, 'AAPL');
    expect(find).toHaveBeenCalledTimes(21);
    now.mockRestore();
  });
});

describe('many connections of one address', () => {
  afterEach(() => {
    delete process.env.SUBSCRIBES_PER_ADDRESS;
    jest.restoreAllMocks();
  });

  // nginx stands between: for the engine every connection comes from 172.18.0.5
  async function visit() {
    process.env.SUBSCRIBES_PER_ADDRESS = '3';
    const { gateway, find } = setup();
    return async (request: IncomingMessage) => {
      find.mockClear();
      const viewer = { rooms: new Set(), join: async () => undefined, emit: jest.fn(), request };
      await gateway.subscribe(viewer as unknown as Socket, 'AAPL');
      return find.mock.calls.length > 0; // was it answered?
    };
  }

  it('ask for the book only so often together, others are not affected', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const answered = await visit();
    const from = (address: string) => answered(requestFrom('172.18.0.5', address));

    for (let i = 0; i < 3; i++) expect(await from('203.0.113.1')).toBe(true);
    expect(await from('203.0.113.1')).toBe(false);
    expect(await from('203.0.113.2')).toBe(true);

    now.mockReturnValue(1_010_000);
    expect(await from('203.0.113.1')).toBe(true);
  });

  it('cannot pretend to be others with a made-up header', async () => {
    const answered = await visit();
    for (let i = 0; i < 3; i++) await answered(requestFrom('203.0.113.1', `198.51.100.${i}`));
    expect(await answered(requestFrom('203.0.113.1', '198.51.100.9'))).toBe(false);
  });

  it('does nothing for a connection which is closed already', async () => {
    const answered = await visit();
    expect(await answered(requestFrom(undefined))).toBe(false);
  });
});

describe('the full book for a new viewer', () => {
  const book = (seq: number): BookDepth => ({
    seq,
    bids: [{ price: '1.00', quantity: `${seq}.00000000` }],
    asks: [],
  });

  function setupBook(getDepth: () => Promise<BookDepth>, latest: () => Promise<BookDepth | null>) {
    const depth = jest.fn(getDepth);
    const gateway = new LiveBookGateway(
      { getDepth: depth } as unknown as OrdersService,
      { latest, latestSeq: async () => (await latest())?.seq ?? null } as unknown as BookFeedService,
      { find: async () => [] } as unknown as Repository<TradeRecord>,
    );
    const room = jest.fn();
    gateway.server = {
      to: () => ({ emit: room }),
      sockets: { adapter: { rooms: new Map([['AAPL', 1]]) } },
    } as unknown as LiveBookGateway['server'];
    // a new viewer comes, the answer is the number of the book they got
    const view = async (instrument = 'AAPL') => {
      const emit = jest.fn();
      const client = { rooms: new Set(), join: async () => undefined, emit, request: requestFrom('203.0.113.1') };
      await gateway.subscribe(client as unknown as Socket, instrument);
      const snapshot = emit.mock.calls.find(([event]) => event === 'snapshot');
      return (snapshot?.[1] as BookDepth | undefined)?.seq;
    };
    return { gateway, depth, room, view };
  }

  it('does not use the queue of the orders again and again', async () => {
    const { depth, view } = setupBook(async () => book(5), async () => null);
    expect(await Promise.all([view(), view(), view()])).toEqual([5, 5, 5]);
    expect(await view()).toBe(5);
    expect(depth).toHaveBeenCalledTimes(1);
  });

  it('is the one from which the next change is counted', async () => {
    const { gateway, room, view } = setupBook(async () => book(5), async () => null);
    await view();
    gateway.sendChanges('AAPL', book(6));
    expect(room).toHaveBeenLastCalledWith('delta', expect.objectContaining({ prevSeq: 5, seq: 6 }));
    expect(await view()).toBe(6);

    gateway.sendChanges('AAPL', book(4)); // late, must not bring the old book back
    expect(await view()).toBe(6);
  });

  it('comes from Redis if another instance is the owner', async () => {
    const { view } = setupBook(async () => Promise.reject(new Error('not the owner')), async () => book(8));
    expect(await view()).toBe(8);
  });

  it('catches up after a lost update', async () => {
    const { gateway, room, view } = setupBook(async () => book(5), async () => book(9));
    await view();
    await gateway.resendSeqs();
    expect(room).toHaveBeenCalledWith('delta', expect.objectContaining({ prevSeq: 5, seq: 9 }));
    expect(await view()).toBe(9);
  });

  it('is asked for again if there was none, and made-up names are not kept', async () => {
    const empty = { seq: 0, bids: [], asks: [] };
    const { depth, view } = setupBook(async () => empty, async () => null);
    await view('NOBODY');
    await view('NOBODY');
    expect(depth).toHaveBeenCalledTimes(2);
  });
});
