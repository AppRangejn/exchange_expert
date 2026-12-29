import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { secretFromFile } from '../config/secret-file';

export const SECRET_HEADER = 'x-wallet-secret';

// this port is open to the world: only the engine, which knows the secret, may
// ask for a wallet. Without a secret this service does not start
@Injectable()
export class InternalSecretGuard implements CanActivate {
  private readonly secret = Buffer.from(secretFromFile('WALLET_SECRET_FILE'));

  canActivate(context: ExecutionContext): boolean {
    const { headers } = context.switchToHttp().getRequest();
    const received = Buffer.from(String(headers[SECRET_HEADER] ?? ''));
    if (received.length !== this.secret.length || !timingSafeEqual(received, this.secret)) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
