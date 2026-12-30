import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { secretFromFile } from '../config/secret-file';

// the money is kept by settlement-service, only it may give the starting funds
@Injectable()
export class WalletService {
  private readonly secret = secretFromFile('WALLET_SECRET_FILE');

  // settlement gives the starting funds when it is asked for a wallet
  async open(userId: string): Promise<void> {
    const url = process.env.SETTLEMENT_URL ?? 'http://localhost:3002';
    try {
      const res = await fetch(`${url}/wallets/${userId}`, {
        headers: { 'x-wallet-secret': this.secret },
        signal: AbortSignal.timeout(3000),
      });
      // every failure is 503: a 401 here would look like an expired login
      if (!res.ok) throw new Error(`settlement answered ${res.status}`);
    } catch {
      throw new ServiceUnavailableException('Гаманець зараз недоступний');
    }
  }
}
