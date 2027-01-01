import { ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MonitoringController } from '../src/monitoring/monitoring.controller';
import { ReconciliationController } from '../src/reconciliation/reconciliation.controller';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service';
import { TradeConsumerService } from '../src/trades/trade-consumer.service';

// anybody can call these two, so calls must not add heavy queries
describe('reconciliation under many requests', () => {
  const answer = { ok: true, trades: 5 };
  let finish: () => void;
  // one transaction = one heavy check
  const transaction = jest.fn(
    () => new Promise((resolve) => (finish = () => resolve(answer))),
  );
  const consumer = {
    queueState: async () => ({ notProcessed: 0, dead: 0 }),
  } as unknown as TradeConsumerService;
  let reconciliation: ReconciliationService;

  beforeEach(() => {
    transaction.mockClear();
    reconciliation = new ReconciliationService({ transaction } as unknown as DataSource);
  });

  it('/status runs one check for many callers and keeps the result', async () => {
    const status = new MonitoringController(consumer, reconciliation);
    const calls = [status.status(), status.status(), status.status()];
    finish();
    await Promise.all(calls);
    const later = await status.status();

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(later.reconciliation).toMatchObject(answer);
  });

  it('compares nothing before the engine has made its tables', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('to_regclass') ? [{ ready: false }] : []));
    const first = new ReconciliationService({
      transaction: (_: string, work: (manager: unknown) => unknown) => work({ query }),
    } as unknown as DataSource);

    await expect(first.check()).rejects.toThrow('The engine is still starting');
    expect(query).toHaveBeenCalledTimes(2); // the time limit and the question
  });

  it('/status shows what it can when the queue and the database are down', async () => {
    const broken = { transaction: async () => Promise.reject(new Error('db is down')) };
    const status = new MonitoringController(
      { queueState: async () => null } as unknown as TradeConsumerService,
      new ReconciliationService(broken as unknown as DataSource),
    );

    expect(await status.status()).toEqual({ queue: null, reconciliation: null });
    expect(await status.metrics()).not.toContain('trades_in_queue');
  });

  it('/trades/reconciliation runs only one check at a time', async () => {
    const controller = new ReconciliationController(reconciliation);
    const first = controller.reconcile('2026-01-01');
    const same = controller.reconcile('2026-01-01');

    await expect(controller.reconcile('2025-01-01')).rejects.toThrow(ServiceUnavailableException);
    finish();
    expect(await same).toBe(await first);
    expect(transaction).toHaveBeenCalledTimes(1);

    const next = controller.reconcile('2025-01-01');
    finish();
    await expect(next).resolves.toBe(answer);
  });

  it('/status and /trades/reconciliation share one check', async () => {
    const status = new MonitoringController(consumer, reconciliation).status();
    const controller = new ReconciliationController(reconciliation);
    const whole = controller.reconcile(); // the same period: the same check

    await expect(controller.reconcile('2026-01-01')).rejects.toThrow(ServiceUnavailableException);
    finish();

    expect(await whole).toBe(answer);
    expect((await status).reconciliation).toMatchObject(answer);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
