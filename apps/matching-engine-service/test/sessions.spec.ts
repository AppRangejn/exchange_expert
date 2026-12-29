import { Controller, Get, INestApplication, Request, UseGuards } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'crypto';
import { AddressInfo } from 'net';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { SessionsService } from '../src/auth/sessions.service';
import { TOKEN_ALGORITHM, TokenKeysService } from '../src/auth/token-keys.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { Session } from '../src/database/entities/session.entity';
import { User } from '../src/database/entities/user.entity';
import { AuthDatabase, authDatabase } from './setup/auth-database';

@Controller('me')
@UseGuards(JwtAuthGuard)
class MeController {
  @Get()
  me(@Request() req: { user: { userId: string } }) {
    return req.user;
  }
}

// real Postgres and real HTTP requests through the guard of the engine
describe('sessions', () => {
  let database: AuthDatabase;
  let app: INestApplication;
  let account: { email: string; password: string };

  beforeAll(async () => {
    database = await authDatabase();
    const module = await Test.createTestingModule({
      imports: [PassportModule],
      controllers: [MeController],
      providers: [
        JwtStrategy,
        { provide: SessionsService, useValue: database.sessions },
        { provide: TokenKeysService, useValue: database.keys },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    await app.listen(0);
  });
  afterAll(async () => {
    await app.close();
    await database.close();
  });
  beforeEach(() => {
    account = { email: `${randomUUID()}@example.com`, password: 'password123' };
  });

  const ask = async (accessToken: string) => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const headers = { authorization: `Bearer ${accessToken}` };
    return (await fetch(`http://localhost:${port}/me`, { headers })).status;
  };
  const rows = () => database.db.getRepository(Session);
  const userId = async () =>
    (await database.db.getRepository(User).findOneByOrFail({ email: account.email })).id;
  // as if the last renewal was a minute ago
  const later = async () =>
    rows().query(
      `update sessions set "expiresAt" = "expiresAt" - interval '1 minute' where "userId" = $1`,
      [await userId()],
    );

  it('a login on the phone does not end the one on the computer', async () => {
    const { auth } = database;
    const computer = await auth.register(account);
    const phone = await auth.login(account);

    await expect(auth.refresh(computer.refreshToken)).resolves.toHaveProperty('accessToken');
    await expect(auth.refresh(phone.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it('after a logout the access token stops at once, only on that device', async () => {
    const { auth } = database;
    const computer = await auth.register(account);
    const phone = await auth.login(account);
    expect(await ask(phone.accessToken)).toBe(200);

    await auth.logout(phone.refreshToken);

    expect(await ask(phone.accessToken)).toBe(401);
    expect(await ask(computer.accessToken)).toBe(200);
    // the access token from before a renewal belongs to the same session
    const renewed = await auth.refresh(computer.refreshToken);
    await auth.logout(renewed.refreshToken);
    expect(await ask(computer.accessToken)).toBe(401);
  });

  it('a used refresh token which comes again later closes the session', async () => {
    const { auth } = database;
    const stolen = await auth.register(account);
    const other = await auth.login(account);
    const owner = await auth.refresh(stolen.refreshToken);
    await later();

    await expect(auth.refresh(stolen.refreshToken)).rejects.toThrow('Увійдіть знову');

    expect(await ask(owner.accessToken)).toBe(401);
    await expect(auth.refresh(owner.refreshToken)).rejects.toThrow('Увійдіть знову');
    expect(await ask(other.accessToken)).toBe(200);
  });

  it('refuses a token with no session or with the session of somebody else', async () => {
    const { auth, jwt, keys } = database;
    await auth.register(account);
    const alice = await userId();
    const bob = await auth.register({ ...account, email: `${randomUUID()}@example.com` });
    const { sid } = jwt.decode(bob.accessToken) as { sid: string };
    const { privateKey } = keys.access;
    const sign = (payload: object) => jwt.sign(payload, { privateKey, algorithm: TOKEN_ALGORITHM });

    expect(await ask(sign({ sub: alice, email: account.email }))).toBe(401);
    expect(await ask(sign({ sub: alice, email: account.email, sid }))).toBe(401);
  });

  it('continues a login which was made before there were sessions', async () => {
    const { auth, jwt, keys } = database;
    await auth.register(account);
    const sub = await userId();
    // its refresh token has no session id, the migration saved the hash
    const old = jwt.sign(
      { sub, email: account.email },
      { privateKey: keys.refresh.privateKey, algorithm: TOKEN_ALGORITHM },
    );
    const refreshTokenHash = createHash('sha256').update(old).digest('hex');
    await rows().update({ userId: sub }, { refreshTokenHash });

    const { accessToken } = await auth.refresh(old);
    expect(await ask(accessToken)).toBe(200);
  });

  it('a failed registration leaves neither the user nor the session', async () => {
    const { auth, sessions } = database;
    const open = jest.spyOn(sessions, 'open').mockRejectedValueOnce(new Error('connection lost'));
    await expect(auth.register(account)).rejects.toThrow('connection lost');
    open.mockRestore();

    await expect(auth.register(account)).resolves.toHaveProperty('accessToken');
  });

  it('removes expired sessions and keeps the 20 used last', async () => {
    const { auth, sessions } = database;
    const first = await auth.register(account);
    const id = await userId();
    const add = (minutes: number) =>
      rows().insert({
        id: randomUUID(),
        userId: id,
        refreshTokenHash: randomUUID(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + minutes * 60_000),
      });
    await add(-1);
    for (let i = 1; i <= 24; i += 1) await add(i); // all older than the first one

    await sessions.removeOld();

    expect(await rows().countBy({ userId: id })).toBe(20);
    expect(await ask(first.accessToken)).toBe(200);
  });
});
