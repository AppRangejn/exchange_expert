import { OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Repository } from 'typeorm';
import { BookFeedService } from '../book-feed.service';
import { INSTRUMENT_PATTERN } from '../dto/submit-order.dto';
import { TradeRecord } from '../entities/trade.entity';
import { OrdersService } from '../orders.service';

const RECENT_TRADES = 20;

/**
 * Трансляція оновлень order book підписаним клієнтам. Кожен клієнт
 * підписується на конкретний інструмент і отримує знімок глибини ринку
 * після кожної зміни.
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class OrdersGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer()
  server: Server;

  constructor(
    private readonly orders: OrdersService,
    private readonly feed: BookFeedService,
    @InjectRepository(TradeRecord) private readonly trades: Repository<TradeRecord>,
  ) {}

  async onModuleInit() {
    // the book may come from another instance
    await this.feed.onBook((instrument, depth) => {
      this.server.to(instrument).emit('book', depth);
    });
    await this.feed.onTrades((instrument, trades) => {
      for (const trade of trades) this.server.to(instrument).emit('trade', trade);
    });
  }

  handleConnection(client: Socket) {
    client.emit('connected', { message: 'ok' });
  }

  @SubscribeMessage('subscribe')
  async subscribe(client: Socket, instrument: string) {
    if (typeof instrument !== 'string' || !INSTRUMENT_PATTERN.test(instrument)) return;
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

    // full picture on request; later changes arrive as 'book'
    try {
      client.emit('snapshot', await this.orders.getDepth(instrument));
    } catch {
      // another instance owns it: send the last book it published
      const stored = await this.feed.latest(instrument).catch(() => null);
      if (stored) client.emit('snapshot', stored);
    }
  }
}
