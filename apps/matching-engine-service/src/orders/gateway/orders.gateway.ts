import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { OrderBookService } from '../order-book.service';

/**
 * Трансляція оновлень order book підписаним клієнтам. Кожен клієнт
 * підписується на конкретний інструмент і отримує знімок глибини ринку
 * після кожної зміни.
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class OrdersGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(private readonly orderBook: OrderBookService) {}

  handleConnection(client: Socket) {
    client.emit('connected', { message: 'ok' });
  }

  @SubscribeMessage('subscribe')
  subscribe(client: Socket, instrument: string) {
    client.join(instrument);
    // full picture on request; later changes arrive as 'book'
    client.emit('snapshot', this.orderBook.depth(instrument));
  }

  broadcastDepth(instrument: string) {
    this.server.to(instrument).emit('book', this.orderBook.depth(instrument));
  }
}
