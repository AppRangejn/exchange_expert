import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { accessSecret } from '../jwt-secrets';
import { SessionsService } from '../sessions.service';

export interface JwtPayload {
  sub: string;
  email: string;
  sid?: string; // the session; tokens made before there were sessions have none
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly sessions: SessionsService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: accessSecret(),
    });
  }

  // the signature and the time are checked already
  async validate({ sub, email, sid }: JwtPayload) {
    if (!(await this.sessions.isActive(sid, sub))) throw new UnauthorizedException();
    return { userId: sub, email };
  }
}
