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
import { SubscribeLimit } from './subscribe-limit';
import { TradeTape } from './trade-tape';
import { BookFeedService } from './book-feed.service';
import { BookDepth } from '../order-book/order-book.types';
import { INSTRUMENT_PATTERN } from '../order-book/instrument';
import { TradeRecord } from '../database/entities/trade.entity';
import { OrdersService } from '../orders/orders.service';
import { WEBSOCKET_OPTIONS } from '../config/websocket-options';

const RESEND_MS = 5000;

/**
 * Live order book over websocket. A client subscribes to one instrument, gets
 * the whole book once and then only the price levels which changed.
 */
@WebSocketGateway(WEBSOCKET_OPTIONS)
export class LiveBookGateway implements OnGatewayConnection, OnModuleInit, OnModuleDestroy {
  @WebSocketServer()
  server: Server;

  private resendTimer?: NodeJS.Timeout;
  private resending = false;
  // the book last sent to each room, the next change is counted from it
  private readonly sent = new Map<string, BookDepth>();
  private readonly subscribeLimit = new SubscribeLimit();
  private readonly tape: TradeTape;

  constructor(
    private readonly orders: OrdersService,
    private readonly feed: BookFeedService,
    @InjectRepository(TradeRecord) trades: Repository<TradeRecord>,
  ) {
    this.tape = new TradeTape(trades);
  }

  async onModuleInit() {
    // the book may come from another instance
    await this.feed.onBook((instrument, depth) => this.sendChanges(instrument, depth));
    await this.feed.onTrades((instrument, trades) => {
      for (const trade of trades) {
        this.server.to(instrument).emit('trade', trade);
        this.tape.sent(instrument, trade.seq);
      }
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
      const rooms = [...this.server.sockets.adapter.rooms.keys()];
      const watched = new Set(rooms.filter((room) => INSTRUMENT_PATTERN.test(room)));
      this.tape.keepOnly(watched);
      for (const room of watched) {
        // an owner which died after saving an order never published it, and on a
        // quiet instrument no request would make anybody take over. Asking for
        // the depth does: a free instrument is loaded from the db and published.
        // With a living owner nothing changes. Not awaited: a busy instrument
        // must not hold back the numbers of the others
        void this.orders.getDepth(room).catch(() => undefined);
        void this.sendMissedTrades(room).catch(() => undefined);
        const stored = await this.feed.latest(room).catch(() => null);
        // only to our own clients, every instance does this for itself
        if (stored) this.server.to(room).emit('head', stored.seq);
      }
    } finally {
      this.resending = false;
    }
  }

  // one query for everybody who watches the instrument, on this instance
  private async sendMissedTrades(instrument: string): Promise<void> {
    const missed = await this.tape.missed(instrument);
    if (missed.length > 0) this.server.to(instrument).emit('trades', missed);
  }

  handleConnection(client: Socket) {
    client.emit('connected', { message: 'ok' });
  }

  @SubscribeMessage('subscribe')
  async subscribe(client: Socket, instrument: string) {
    if (typeof instrument !== 'string' || !INSTRUMENT_PATTERN.test(instrument)) return;
    // not answered, not disconnected: a real page asks again in 2 s
    if (!this.subscribeLimit.allows(client)) return;

    // one connection watches one instrument: leave the previous one. Other
    // rooms (the own id, the wallet) do not look like an instrument
    for (const room of [...client.rooms]) {
      if (room !== instrument && INSTRUMENT_PATTERN.test(room)) await client.leave(room);
    }
    await client.join(instrument);

    client.emit('trades', await this.tape.recent(instrument));

    // full picture on request; later changes arrive as 'delta'
    try {
      client.emit('snapshot', await this.orders.getDepth(instrument));
    } catch {
      // another instance owns it: send the last book it published
      const stored = await this.feed.latest(instrument).catch(() => null);
      if (stored) client.emit('snapshot', stored);
    }
  }
}
