import { FundsService } from '../../src/orders/funds.service';

// for tests about other things: everybody has enough of everything
export const noFundsCheck = {
  check: async () => undefined,
  withStartingFunds: <T>(_: string, work: () => Promise<T>) => work(),
} as unknown as FundsService;
