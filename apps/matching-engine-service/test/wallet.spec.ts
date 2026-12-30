import { Socket } from 'socket.io';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { FundsService } from '../src/orders/funds.service';
import { WalletTicketService } from '../src/wallet/wallet-ticket.service';
import { WalletController } from '../src/wallet/wallet.controller';
import { WalletGateway } from '../src/wallet/wallet.gateway';
import { WalletService } from '../src/wallet/wallet.service';
import { useTestKeys } from './setup/test-keys';

// needs a real Redis
describe('wallet', () => {
  useTestKeys();
  const tickets = new WalletTicketService();
  const gateway = new WalletGateway(tickets, {} as unknown as BookFeedService);
  const wallet = new WalletService();
  const controller = new WalletController({} as FundsService, tickets);
  const alice = { user: { userId: 'alice' } };
  const client = () => ({ join: jest.fn() }) as unknown as Socket;
  const realFetch = global.fetch;

  afterEach(() => (global.fetch = realFetch));
  afterAll(() => tickets.onApplicationShutdown());

  it('opens the own room with a ticket, only once', async () => {
    const { ticket } = await controller.ticket(alice);
    const first = client();
    const second = client();

    expect(await gateway.watch(first, ticket)).toEqual({ ok: true });
    expect(first.join).toHaveBeenCalledWith('user:alice');
    expect(await gateway.watch(second, ticket)).toEqual({ ok: false });
    expect(second.join).not.toHaveBeenCalled();
  });

  it('refuses a made up ticket or a user name instead of it', async () => {
    const socket = client();

    expect(await gateway.watch(socket, 'user:alice')).toEqual({ ok: false });
    expect(await gateway.watch(socket, {} as unknown as string)).toEqual({ ok: false });
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('opens the wallet of the given user in settlement', async () => {
    const fetchMock = jest.fn(async (url: string) => {
      void url;
      return new Response('[]');
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    await wallet.open('alice');

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/wallets\/alice$/);
  });

  it('answers 503, never 401, when settlement fails', async () => {
    for (const fail of [
      async () => new Response('', { status: 401 }),
      async () => new Response('', { status: 500 }),
      async () => Promise.reject(new Error('timeout')),
    ]) {
      global.fetch = fail as unknown as typeof fetch;
      await expect(wallet.open('alice')).rejects.toMatchObject({ status: 503 });
    }
  });
});
