import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface Balance {
  asset: string; // "$CASH" is money
  balance: string;
}

// the money is kept by settlement-service, here we only ask for it
@Injectable()
export class WalletService {
  async balances(userId: string): Promise<Balance[]> {
    const url = process.env.SETTLEMENT_URL ?? 'http://localhost:3002';
    try {
      const res = await fetch(`${url}/wallets/${userId}`, {
        headers: { 'x-wallet-secret': process.env.WALLET_SECRET ?? '' },
        signal: AbortSignal.timeout(3000),
      });
      // every failure is 503: a 401 here would look like an expired login
      if (!res.ok) throw new Error(`settlement answered ${res.status}`);
      return (await res.json()) as Balance[];
    } catch {
      throw new ServiceUnavailableException('Гаманець зараз недоступний');
    }
  }
}
