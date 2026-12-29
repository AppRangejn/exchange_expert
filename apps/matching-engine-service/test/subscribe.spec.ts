import { Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { LiveBookGateway } from '../src/live-book/live-book.gateway';
import { OrdersService } from '../src/orders/orders.service';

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
