import { OnModuleInit } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { BookFeedService } from '../live-book/book-feed.service';
import { SubscribeLimit } from '../live-book/subscribe-limit';
import { WalletTicketService } from './wallet-ticket.service';
import { WEBSOCKET_OPTIONS } from '../config/websocket-options';

// cannot clash with an instrument room: ":" is not allowed in instrument names
const room = (userId: string) => `user:${userId}`;

@WebSocketGateway(WEBSOCKET_OPTIONS)
export class WalletGateway implements OnModuleInit {
  @WebSocketServer()
  server: Server;

  private readonly watchLimit = new SubscribeLimit();

  constructor(
    private readonly tickets: WalletTicketService,
    private readonly feed: BookFeedService,
  ) {}

  async onModuleInit() {
    await this.feed.onWallets((userIds) => {
      for (const userId of userIds) this.server.to(room(userId)).emit('wallet-changed');
    });
  }

  // the returned value is the answer to the client
  @SubscribeMessage('watch-wallet')
  async watch(client: Socket, ticket: string): Promise<{ ok: boolean }> {
    if (typeof ticket !== 'string' || ticket.length > 100) return { ok: false };
    // every ticket is looked up in Redis
    if (!this.watchLimit.allows(client)) return { ok: false };
    const userId = await this.tickets.redeem(ticket);
    if (!userId) return { ok: false };
    await client.join(room(userId));
    return { ok: true };
  }
}
