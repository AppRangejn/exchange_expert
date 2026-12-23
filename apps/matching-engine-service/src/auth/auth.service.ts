import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { User } from './entities/user.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtPayload } from './strategies/jwt.strategy';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

const refreshSecret = () => process.env.JWT_REFRESH_SECRET ?? 'change-me-refresh';

// not bcrypt: it reads only the first 72 bytes, which are the same in every
// token of one user, so an old token would pass. A token is long and random
// enough for a fast hash
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<TokenPair> {
    const existing = await this.users.findOne({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException('Email вже зареєстровано');
    }
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.users.save(
      this.users.create({ email: dto.email, passwordHash }),
    );
    return this.issueTokens(user);
  }

  async login(dto: LoginDto): Promise<TokenPair> {
    const user = await this.users.findOne({ where: { email: dto.email } });
    if (!user) {
      throw new UnauthorizedException('Невірний email або пароль');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Невірний email або пароль');
    }
    return this.issueTokens(user);
  }

  // one refresh token works once: it is exchanged for a new pair
  async refresh(token: string): Promise<TokenPair> {
    const userId = this.verifyRefresh(token);
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw this.invalidRefresh();

    const tokens = this.signTokens(user);
    // compare and replace in one statement: of two parallel calls only one wins
    const result = await this.users.update(
      { id: user.id, refreshTokenHash: hashToken(token) },
      { refreshTokenHash: hashToken(tokens.refreshToken) },
    );
    if (result.affected !== 1) throw this.invalidRefresh();
    return tokens;
  }

  // forgets the token; an old one does not end a newer session
  async logout(token: string): Promise<void> {
    const userId = this.verifyRefresh(token);
    await this.users.update(
      { id: userId, refreshTokenHash: hashToken(token) },
      { refreshTokenHash: null },
    );
  }

  private verifyRefresh(token: string): string {
    try {
      return this.jwt.verify<JwtPayload>(token, { secret: refreshSecret() }).sub;
    } catch {
      throw this.invalidRefresh();
    }
  }

  private invalidRefresh() {
    return new UnauthorizedException('Увійдіть знову');
  }

  private signTokens(user: User): TokenPair {
    const payload = { sub: user.id, email: user.email };
    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_ACCESS_SECRET ?? 'change-me-access',
      expiresIn: '15m',
    });
    // jwtid: two tokens made in the same second must still differ
    const refreshToken = this.jwt.sign(payload, {
      secret: refreshSecret(),
      expiresIn: '7d',
      jwtid: randomUUID(),
    });
    return { accessToken, refreshToken };
  }

  private async issueTokens(user: User): Promise<TokenPair> {
    const tokens = this.signTokens(user);
    user.refreshTokenHash = hashToken(tokens.refreshToken);
    await this.users.save(user);
    return tokens;
  }
}
