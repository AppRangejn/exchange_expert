import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import OrderBookPage from '@/app/orderbook/page';
import type { Trade } from '@/lib/orderbook/types';
import { TestServer } from './test-server';

// The real page with a real websocket. The test breaks the connection or loses
// an update, and checks what the user sees
let mockUrl = '';
jest.mock('@/lib/ws-url', () => ({
  get WS_URL() {
    return mockUrl;
  },
}));

const BTC = 'BTC';
const ETH = 'ETH';
const NO_CONNECTION = 'Немає зв’язку з сервером, пробуємо ще';
// socket.io tries again after 0.5-1.5 s, then after 1-3 s
const RECONNECT = { timeout: 8000 };
jest.setTimeout(20_000);

const level = (price: string, quantity: string) => ({ price, quantity });
const bobsTrade: Trade = {
  id: 'trade-1',
  seq: 1,
  price: '100.00',
  quantity: '1.00000000',
  executedAt: '2026-01-01T12:00:00.000Z',
};

// the cells of a table on the screen, row by row
function table(title: string): string[][] {
  const card = screen.getByRole('heading', { name: title }).parentElement as HTMLElement;
  return [...card.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent ?? ''),
  );
}
const asks = () => table('Asks (продають)');
const seesStatus = (status: string, options = {}) =>
  screen.findByText(`Статус з'єднання: ${status}`, {}, options);

describe('the order book page after a lost connection or update', () => {
  let server: TestServer;

  // Alice looks at BTC: 1 is for sale for 100, the number of the book is 7
  beforeEach(async () => {
    server = new TestServer();
    server.books.AAPL = { seq: 1, bids: [], asks: [] }; // the page opens with it
    server.books[BTC] = { seq: 7, bids: [], asks: [level('100.00', '1.00000000')] };
    await server.start();
    mockUrl = server.url;
    render(<OrderBookPage />);
    await seesStatus('live');
    fireEvent.click(screen.getByRole('button', { name: BTC }));
    await seesStatus('live');
    expect(asks()).toEqual([['100.00', '1']]);
    // the connection of the previous instrument is closed
    await waitFor(() => expect(server.connections).toBe(1));
    server.asked = [BTC];
  });
  afterEach(() => server.stop());

  it('shows what happened while there was no connection', async () => {
    await server.stop();
    await seesStatus('reconnecting');
    await screen.findByText(NO_CONNECTION, {}, RECONNECT);

    // Bob buys it, and somebody else sells for 105
    server.books[BTC] = { seq: 9, bids: [], asks: [level('105.00', '2.00000000')] };
    server.trades = [bobsTrade];
    await server.start();

    await seesStatus('live', RECONNECT);
    expect(asks()).toEqual([['105.00', '2']]);
    expect(table('Останні угоди').map(([, ...trade]) => trade)).toEqual([['100.00', '1']]);
    expect(screen.queryByText(NO_CONNECTION)).toBeNull();
  });

  it('asks for the full book when an update in the middle is lost', async () => {
    server.silent = true;
    // number 8 never comes
    server.send('delta', { prevSeq: 8, seq: 9, bids: [], asks: [level('105.00', '2.00000000')] });

    await seesStatus('stale');
    // it asked at once, and did not apply a change which does not fit
    await waitFor(() => expect(server.asked).toEqual([BTC, BTC]));
    expect(asks()).toEqual([['100.00', '1']]);

    server.books[BTC] = { seq: 9, bids: [], asks: [level('105.00', '2.00000000')] };
    server.silent = false;
    await seesStatus('live', RECONNECT);
    expect(asks()).toEqual([['105.00', '2']]);
  });

  it('notices that the last update is lost', async () => {
    server.send('head', 7); // nothing new, nothing to ask
    server.books[BTC] = { seq: 8, bids: [], asks: [] };
    server.send('head', 8);

    await waitFor(() => expect(asks()).toEqual([]));
    await seesStatus('live');
    expect(server.asked).toEqual([BTC, BTC]);
  });

  it('asks again when the server does not answer after a reconnect', async () => {
    server.silent = true;
    server.cut();
    await waitFor(() => expect(server.asked).toEqual([BTC, BTC]), RECONNECT);
    await seesStatus('reconnecting'); // connected, but the book is still old

    server.books[BTC] = { seq: 8, bids: [], asks: [] };
    server.silent = false;
    await seesStatus('live', RECONNECT);
    expect(asks()).toEqual([]);
  });

  it('accepts a book with a smaller number after a restart', async () => {
    server.books[BTC] = { seq: 1, bids: [], asks: [level('105.00', '2.00000000')] };
    server.cut();
    await seesStatus('reconnecting');
    await seesStatus('live', RECONNECT);
    expect(asks()).toEqual([['105.00', '2']]);

    // and the next changes are counted from it
    server.send('delta', { prevSeq: 1, seq: 2, bids: [], asks: [level('105.00', '0')] });
    await waitFor(() => expect(asks()).toEqual([]));
  });

  it('asks for the instrument which is open now', async () => {
    server.books[ETH] = { seq: 3, bids: [], asks: [level('50.00', '4.00000000')] };
    fireEvent.change(screen.getByPlaceholderText('Інструмент'), { target: { value: 'eth' } });
    fireEvent.click(screen.getByRole('button', { name: 'Показати' }));
    await seesStatus('live');
    expect(asks()).toEqual([['50.00', '4']]);
    await waitFor(() => expect(server.connections).toBe(1));

    server.cut();
    await seesStatus('reconnecting');
    await seesStatus('live', RECONNECT);
    expect(server.asked).toEqual([BTC, ETH, ETH]);
    expect(asks()).toEqual([['50.00', '4']]);
  });
});
