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
import { AddressLimit } from './address-limit';
import { SubscribeLimit } from './subscribe-limit';
import { TradeTape } from './trade-tape';
import { BookFeedService } from './book-feed.service';
import { BookDepth } from '../order-book/order-book.types';
import { INSTRUMENT_PATTERN } from '../order-book/instrument';
import { TradeRecord } from '../database/entities/trade.entity';
import { OrdersService } from '../orders/orders.service';
import { userAddress } from '../config/user-address';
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
  // books being loaded right now: viewers who come together share one request
  private readonly loading = new Map<string, Promise<BookDepth | null>>();
  private readonly subscribeLimit = new SubscribeLimit();
  private readonly addressLimit = new AddressLimit();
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
    // repeated, or overtaken by a newer one which resendSeqs() found in Redis
    if (previous && depth.seq <= previous.seq) return;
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
        const seq = await this.feed.latestSeq(room).catch(() => null);
        if (seq === null) continue;
        // An update can get lost on its way to us. New viewers get our last book,
        // so it must catch up, or they would stay behind for good
        const ours = this.sent.get(room);
        if (ours && ours.seq < seq) {
          const stored = await this.feed.latest(room).catch(() => null);
          if (stored) this.sendChanges(room, stored);
        }
        // only to our own clients, every instance does this for itself
        this.server.to(room).emit('head', seq);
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
    const address = userAddress(client.request);
    if (!address || !this.addressLimit.allows(address)) return;

    // one connection watches one instrument: leave the previous one. Other
    // rooms (the own id, the wallet) do not look like an instrument
    for (const room of [...client.rooms]) {
      if (room !== instrument && INSTRUMENT_PATTERN.test(room)) await client.leave(room);
    }
    await client.join(instrument);

    // Full picture on request; later changes arrive as 'delta'. Before the trades:
    // they are only in the database, and the book is shown without it too
    const book = await this.fullBook(instrument);
    if (book) client.emit('snapshot', book);

    try {
      client.emit('trades', await this.tape.recent(instrument));
    } catch {
      // the page has its book and will not ask again: resendSeqs() sends them
      this.tape.sendAgain(instrument);
    }
  }

  // Anybody can ask for a book, without a login. So viewers get the last one
  // which was sent: it costs nothing, and the next 'delta' is counted from it.
  // Reading it from the engine takes a place in the queue of the orders
  private async fullBook(instrument: string): Promise<BookDepth | null> {
    const last = this.sent.get(instrument);
    if (last) return last;

    let loading = this.loading.get(instrument);
    if (!loading) {
      loading = this.loadBook(instrument).finally(() => this.loading.delete(instrument));
      this.loading.set(instrument, loading);
    }
    return loading;
  }

  // nothing was sent yet since this instance started
  private async loadBook(instrument: string): Promise<BookDepth | null> {
    const book = await this.orders
      .getDepth(instrument)
      // another instance owns it: the last book it published
      .catch(() => this.feed.latest(instrument))
      .catch(() => null);

    // an update came while we were waiting, the next one is counted from it
    const last = this.sent.get(instrument);
    if (last) return last;
    // 0 = no orders with this name. Not kept: anybody can make up names
    if (book && book.seq > 0) this.sent.set(instrument, book);
    return book;
  }
}
