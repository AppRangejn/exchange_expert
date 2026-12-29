import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { SessionsService } from '../sessions.service';
import { TOKEN_ALGORITHM, TokenKeysService } from '../token-keys.service';

export interface JwtPayload {
  sub: string;
  email: string;
  sid?: string; // the session; tokens made before there were sessions have none
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly sessions: SessionsService,
    keys: TokenKeysService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: keys.access.publicKey,
      algorithms: [TOKEN_ALGORITHM],
    });
  }

  // the signature and the time are checked already
  async validate({ sub, email, sid }: JwtPayload) {
    if (!(await this.sessions.isActive(sid, sub))) throw new UnauthorizedException();
    return { userId: sub, email };
  }
}
