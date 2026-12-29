import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { User } from '../database/entities/user.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import { SESSION_SECONDS, SessionsService } from './sessions.service';
import { TOKEN_ALGORITHM, TokenKeysService } from './token-keys.service';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

// Postgres code for "this value must be unique"
const UNIQUE_VIOLATION = '23505';

// how slow bcrypt is: every next number doubles the time
const BCRYPT_ROUNDS = 10;

// Compared when the email is unknown. bcrypt takes about 60 ms, and without it
// a quick answer would show that nobody has registered this email
const NOBODYS_HASH = bcrypt.hashSync(randomUUID(), BCRYPT_ROUNDS);

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
    private readonly sessions: SessionsService,
    private readonly keys: TokenKeysService,
  ) {}

  async register(dto: RegisterDto): Promise<TokenPair> {
    const user = this.users.create({
      id: randomUUID(), // known before saving, the tokens need it
      email: dto.email,
      passwordHash: await bcrypt.hash(dto.password, BCRYPT_ROUNDS),
    });
    const sessionId = randomUUID();
    const tokens = this.signTokens(user, sessionId);
    try {
      // both or nothing: without the session the user would see an error, and
      // "already registered" on the next try
      await this.users.manager.transaction(async (db) => {
        await db.insert(User, user); // the unique index decides who got the email first
        await this.sessions.open(sessionId, user.id, tokens.refreshToken, db);
      });
    } catch (err) {
      if (
        err instanceof QueryFailedError &&
        (err.driverError as { code?: string }).code === UNIQUE_VIOLATION
      ) {
        throw new ConflictException('Email вже зареєстровано');
      }
      throw err;
    }
    return tokens;
  }

  async login(dto: LoginDto): Promise<TokenPair> {
    const user = await this.users.findOne({ where: { email: dto.email } });
    // always compared, so the time of the answer does not depend on the email
    const valid = await bcrypt.compare(dto.password, user?.passwordHash ?? NOBODYS_HASH);
    if (!user || !valid) {
      throw new UnauthorizedException('Невірний email або пароль');
    }
    const sessionId = randomUUID();
    const tokens = this.signTokens(user, sessionId);
    await this.sessions.open(sessionId, user.id, tokens.refreshToken);
    return tokens;
  }

  // one refresh token works once: it is exchanged for a new pair
  async refresh(token: string): Promise<TokenPair> {
    const { sub, sid } = this.verifyRefresh(token);
    const session = await this.sessions.find(sub, token);
    if (!session) {
      // signed by us, but not the current one: closed or used before
      if (sid) await this.sessions.closeStolen(sid, sub);
      throw this.invalidRefresh();
    }
    const user = await this.users.findOne({ where: { id: sub } });
    if (!user) throw this.invalidRefresh();

    const tokens = this.signTokens(user, session.id);
    if (!(await this.sessions.renew(session.id, token, tokens.refreshToken))) {
      throw this.invalidRefresh();
    }
    return tokens;
  }

  // ends only the session of this token, other devices stay logged in
  async logout(token: string): Promise<void> {
    const { sub, sid } = this.verifyRefresh(token);
    const id = sid ?? (await this.sessions.find(sub, token))?.id;
    if (id) await this.sessions.close(id, sub);
  }

  private verifyRefresh(token: string): JwtPayload {
    try {
      return this.jwt.verify<JwtPayload>(token, {
        publicKey: this.keys.refresh.publicKey,
        algorithms: [TOKEN_ALGORITHM],
      });
    } catch {
      throw this.invalidRefresh();
    }
  }

  private invalidRefresh() {
    return new UnauthorizedException('Увійдіть знову');
  }

  private signTokens(user: User, sessionId: string): TokenPair {
    const payload: JwtPayload = { sub: user.id, email: user.email, sid: sessionId };
    const accessToken = this.jwt.sign(payload, {
      privateKey: this.keys.access.privateKey,
      algorithm: TOKEN_ALGORITHM,
      expiresIn: '15m',
    });
    // jwtid: two tokens made in the same second must still differ
    const refreshToken = this.jwt.sign(payload, {
      privateKey: this.keys.refresh.privateKey,
      algorithm: TOKEN_ALGORITHM,
      expiresIn: SESSION_SECONDS,
      jwtid: randomUUID(),
    });
    return { accessToken, refreshToken };
  }
}
