import { Repository } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { MonitoringController } from '../src/monitoring/monitoring.controller';
import { TradeRecord } from '../src/database/entities/trade.entity';
import { OrderBookService } from '../src/order-book/order-book.service';

describe('engine /status and /metrics', () => {
  function monitoring(count: () => Promise<number>) {
    return new MonitoringController(
      { count } as unknown as Repository<TradeRecord>,
      { ownedInstruments: () => [] } as unknown as InstrumentOwnershipService,
      new OrderBookService(),
    );
  }

  it('builds the status once for many callers', async () => {
    const count = jest.fn(async () => 3);
    const controller = monitoring(count);

    await Promise.all([controller.status(), controller.status(), controller.status()]);

    expect(count).toHaveBeenCalledTimes(1);
  });

  it('still answers when the database does not', async () => {
    const controller = monitoring(async () => {
      throw new Error('db is down');
    });

    expect((await controller.status()).tradesWaitingToPublish).toBeNull();
    const metrics = await controller.metrics();
    expect(metrics).toContain('owned_instruments 0');
    expect(metrics).not.toContain('trades_waiting_to_publish');
  });
});
