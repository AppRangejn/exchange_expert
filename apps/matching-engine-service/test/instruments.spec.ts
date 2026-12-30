import { SubmitOrderDto } from '../src/orders/dto/submit-order.dto';
import { BookFeedService } from '../src/live-book/book-feed.service';
import { OrdersController } from '../src/orders/orders.controller';
import { OrdersService } from '../src/orders/orders.service';

describe('list of instruments', () => {
  afterEach(() => delete process.env.INSTRUMENTS);

  const submitOrder = jest.fn(async () => []);
  const start = () =>
    new OrdersController(
      { submitOrder } as unknown as OrdersService,
      { walletChanged: () => undefined } as unknown as BookFeedService,
    );
  const send = async (controller: OrdersController, instrument: string) => {
    submitOrder.mockClear();
    const dto: SubmitOrderDto = { instrument, side: 'buy', price: 1, quantity: 1 };
    const req = { user: { userId: 'alice' }, headers: {} } as Parameters<typeof controller.submit>[1];
    return controller.submit(dto, req);
  };

  it('refuses an order for an unknown instrument before anything is saved', async () => {
    const controller = start();

    await expect(send(controller, 'XYZ123')).rejects.toMatchObject({ status: 400 });
    expect(submitOrder).not.toHaveBeenCalled();

    await send(controller, 'AAPL');
    expect(submitOrder).toHaveBeenCalled();
  });

  it('takes the list from the settings, "*" is any name', async () => {
    process.env.INSTRUMENTS = 'GOLD, OIL';
    await expect(send(start(), 'OIL')).resolves.toEqual([]);
    await expect(send(start(), 'AAPL')).rejects.toMatchObject({ status: 400 });

    process.env.INSTRUMENTS = '*';
    await expect(send(start(), 'XYZ123')).resolves.toEqual([]);
  });

  it.each(['', 'AAPL,', 'aapl', 'AAPL;BTC'])('does not start with the list "%s"', (list) => {
    process.env.INSTRUMENTS = list;
    expect(start).toThrow('INSTRUMENTS must be names');
  });
});
