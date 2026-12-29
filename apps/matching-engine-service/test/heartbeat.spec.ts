import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { LiveBookGateway } from '../src/live-book/live-book.gateway';
import { OrdersService } from '../src/orders/orders.service';
import { WalletTicketService } from '../src/wallet/wallet-ticket.service';
import { WalletGateway } from '../src/wallet/wallet.gateway';

// both gateways share one server, and the one which starts first decides its
// settings, so each of them is checked alone
describe.each([
  ['order book', LiveBookGateway],
  ['wallet', WalletGateway],
])('websocket of the %s', (_, gateway) => {
  it('lets a page notice a hung server within 10 seconds', async () => {
    const feed = { onBook: jest.fn(), onTrades: jest.fn(), onWallets: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        gateway,
        { provide: BookFeedService, useValue: feed },
        { provide: OrdersService, useValue: {} },
        { provide: WalletTicketService, useValue: {} },
        { provide: getRepositoryToken(TradeRecord), useValue: {} },
      ],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');

    // the first answer of socket.io: "0" and JSON with the settings which the
    // browser will use
    const res = await fetch(`${await app.getUrl()}/socket.io/?EIO=4&transport=polling`);
    const { pingInterval, pingTimeout } = JSON.parse((await res.text()).slice(1));
    await app.close();

    // the page gives up when no ping comes for this long
    expect(pingInterval + pingTimeout).toBeLessThanOrEqual(10_000);
  });
});
