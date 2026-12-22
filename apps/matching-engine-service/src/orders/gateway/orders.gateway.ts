import { OnModuleInit } from '@nestjs/common';
import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { BookFeedService } from '../book-feed.service';
import { INSTRUMENT_PATTERN } from '../dto/submit-order.dto';
import { OrdersService } from '../orders.service';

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
  ) {}

  async onModuleInit() {
    // the book may come from another instance
    await this.feed.onBook((instrument, depth) => {
      this.server.to(instrument).emit('book', depth);
    });
  }

  handleConnection(client: Socket) {
    client.emit('connected', { message: 'ok' });
  }

  @SubscribeMessage('subscribe')
  async subscribe(client: Socket, instrument: string) {
    if (typeof instrument !== 'string' || !INSTRUMENT_PATTERN.test(instrument)) return;
    await client.join(instrument);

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
