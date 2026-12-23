import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

export const SECRET_HEADER = 'x-wallet-secret';

// this port is open to the world: only the engine, which knows the secret, may
// ask for a wallet. No secret in the settings means nobody gets in
@Injectable()
export class InternalSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers } = context.switchToHttp().getRequest();
    const secret = Buffer.from(process.env.WALLET_SECRET ?? '');
    const received = Buffer.from(String(headers[SECRET_HEADER] ?? ''));
    if (secret.length === 0 || received.length !== secret.length || !timingSafeEqual(received, secret)) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
