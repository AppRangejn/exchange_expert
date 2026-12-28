import { BadRequestException } from '@nestjs/common';
import { ReconciliationController } from '../src/reconciliation/reconciliation.controller';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service';

describe('dates of the reconciliation', () => {
  const check = jest.fn(async () => ({ ok: true }));
  const controller = new ReconciliationController({ check } as unknown as ReconciliationService);

  beforeEach(() => check.mockClear());

  // a real date for JavaScript, but Postgres cannot store it and fails
  const TOO_OLD = '-100000-01-01T00:00:00.000Z';

  it.each([
    ['from is not a date', 'yesterday', undefined],
    ['to is not a date', undefined, '2026-13-45'],
    ['from is too old', TOO_OLD, undefined],
    ['to is too old', undefined, TOO_OLD],
  ])('answers 400 and does not ask the database: %s', (_, from, to) => {
    expect(() => controller.reconcile(from, to)).toThrow(BadRequestException);
    expect(check).not.toHaveBeenCalled();
  });

  it('passes a normal period on', async () => {
    await controller.reconcile('2026-01-01', '2026-02-01');
    expect(check).toHaveBeenCalledWith(new Date('2026-01-01'), new Date('2026-02-01'));
  });
});
