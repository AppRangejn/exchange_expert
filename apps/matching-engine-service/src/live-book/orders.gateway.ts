import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { diffBooks } from './book-delta';
import { BookFeedService } from './book-feed.service';
import { BookDepth } from '../order-book/order-book.types';
import { INSTRUMENT_PATTERN } from '../orders/dto/submit-order.dto';
import { TradeRecord } from '../database/entities/trade.entity';
import { OrdersService } from '../orders/orders.service';
import { WEBSOCKET_OPTIONS } from '../config/websocket-options';

const RECENT_TRADES = 20;
const RESEND_MS = 5000;
// subscribing needs no login and costs database queries, so one connection can
// do it only so often. The website asks once, and every 2 s while unanswered
const SUBSCRIBE_LIMIT = 20;
const SUBSCRIBE_WINDOW_MS = 10_000;

interface SubscribeCount {
  since: number;
  count: number;
}

/**
 * Live order book over websocket. A client subscribes to one instrument, gets
 * the whole book once and then only the price levels which changed.
 */
@WebSocketGateway(WEBSOCKET_OPTIONS)
export class OrdersGateway implements OnGatewayConnection, OnModuleInit, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private resendTimer?: NodeJS.Timeout;
  private resending = false;
  // the book last sent to each room, the next change is counted from it
  private readonly sent = new Map<string, BookDepth>();
  // dropped by itself together with the connection
  private readonly subscribes = new WeakMap<Socket, SubscribeCount>();

  constructor(
    private readonly orders: OrdersService,
    private readonly feed: BookFeedService,
    @InjectRepository(TradeRecord) private readonly trades: Repository<TradeRecord>,
  ) {}

  async onModuleInit() {
    // the book may come from another instance
    await this.feed.onBook((instrument, depth) => this.sendChanges(instrument, depth));
    await this.feed.onTrades((instrument, trades) => {
      for (const trade of trades) this.server.to(instrument).emit('trade', trade);
    });
    this.resendTimer = setInterval(() => void this.resendSeqs(), RESEND_MS);
  }

  onModuleDestroy() {
    clearInterval(this.resendTimer);
  }

  // Watchers get only what changed. The first time there is nothing to compare
  // with, so the whole book goes out
  sendChanges(instrument: string, depth: BookDepth): void {
    const previous = this.sent.get(instrument);
    this.sent.set(instrument, depth);
    const room = this.server.to(instrument);
    if (previous) room.emit('delta', diffBooks(previous, depth));
    else room.emit('book', depth);
  }

  // A client sees a missed update only when the next one arrives. If the lost
  // one was the last, nothing arrives, so the latest number is repeated: a
  // client which is behind asks for the full book
  async resendSeqs(): Promise<void> {
    if (this.resending) return; // the previous round is still working
    this.resending = true;
    try {
      for (const room of this.server.sockets.adapter.rooms.keys()) {
        if (!INSTRUMENT_PATTERN.test(room)) continue;
        // an owner which died after saving an order never published it, and on a
        // quiet instrument no request would make anybody take over. Asking for
        // the depth does: a free instrument is loaded from the db and published.
        // With a living owner nothing changes. Not awaited: a busy instrument
        // must not hold back the numbers of the others
        void this.orders.getDepth(room).catch(() => undefined);
        const stored = await this.feed.latest(room).catch(() => null);
        // only to our own clients, every instance does this for itself
        if (stored) this.server.to(room).emit('head', stored.seq);
      }
    } finally {
      this.resending = false;
    }
  }

  handleConnection(client: Socket) {
    client.emit('connected', { message: 'ok' });
  }

  @SubscribeMessage('subscribe')
  async subscribe(client: Socket, instrument: string) {
    if (typeof instrument !== 'string' || !INSTRUMENT_PATTERN.test(instrument)) return;
    if (!this.maySubscribe(client)) return;

    // one connection watches one instrument: leave the previous one. Other
    // rooms (the own id, the wallet) do not look like an instrument
    for (const room of [...client.rooms]) {
      if (room !== instrument && INSTRUMENT_PATTERN.test(room)) await client.leave(room);
    }
    await client.join(instrument);

    // any instance can read the history, no ownership needed.
    // Only these columns: who bought and sold stays private
    const recent = await this.trades.find({
      select: { id: true, instrument: true, price: true, quantity: true, executedAt: true },
      where: { instrument },
      order: { executedAt: 'DESC' },
      take: RECENT_TRADES,
    });
    client.emit('trades', recent);

    // full picture on request; later changes arrive as 'delta'
    try {
      client.emit('snapshot', await this.orders.getDepth(instrument));
    } catch {
      // another instance owns it: send the last book it published
      const stored = await this.feed.latest(instrument).catch(() => null);
      if (stored) client.emit('snapshot', stored);
    }
  }

  private maySubscribe(client: Socket): boolean {
    const now = Date.now();
    let window = this.subscribes.get(client);
    if (!window || now - window.since >= SUBSCRIBE_WINDOW_MS) {
      window = { since: now, count: 0 };
      this.subscribes.set(client, window);
    }
    window.count += 1;
    // not answered, not disconnected: a real page asks again in 2 s
    return window.count <= SUBSCRIBE_LIMIT;
  }
}
