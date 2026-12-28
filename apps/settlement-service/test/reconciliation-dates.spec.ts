import { BadRequestException } from '@nestjs/common';
import { TradesController } from '../src/trades/trades.controller';
import { TradesService } from '../src/trades/trades.service';

describe('dates of the reconciliation', () => {
  const reconcile = jest.fn(async () => ({ ok: true }));
  const controller = new TradesController({ reconcile } as unknown as TradesService);

  beforeEach(() => reconcile.mockClear());

  // a real date for JavaScript, but Postgres cannot store it and fails
  const TOO_OLD = '-100000-01-01T00:00:00.000Z';

  it.each([
    ['from is not a date', 'yesterday', undefined],
    ['to is not a date', undefined, '2026-13-45'],
    ['from is too old', TOO_OLD, undefined],
    ['to is too old', undefined, TOO_OLD],
  ])('answers 400 and does not ask the database: %s', (_, from, to) => {
    expect(() => controller.reconcile(from, to)).toThrow(BadRequestException);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('passes a normal period on', async () => {
    await controller.reconcile('2026-01-01', '2026-02-01');
    expect(reconcile).toHaveBeenCalledWith(new Date('2026-01-01'), new Date('2026-02-01'));
  });
});
