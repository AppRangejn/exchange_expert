import { UnauthorizedException } from '@nestjs/common';
import { createHmac, generateKeyPairSync } from 'crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import * as jwt from 'jsonwebtoken';
import { tmpdir } from 'os';
import { join } from 'path';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { TokenKeysService } from '../src/auth/token-keys.service';
import { databaseOptions } from '../src/database/database.config';
import { AuthDatabase, authDatabase } from './setup/auth-database';
import { makeKeys } from './setup/test-keys';

describe('keys of this installation', () => {
  const read = (keys: ReturnType<typeof makeKeys>) =>
    [
      join(keys.folder, 'access.pem'),
      join(keys.folder, 'refresh.pem'),
      keys.walletSecretFile,
      keys.redisPasswordFile,
      keys.databasePasswordFile,
    ].map((file) => readFileSync(file, 'utf8'));

  it('are made once, and are different everywhere', () => {
    const first = makeKeys();
    const before = read(first);
    const again = makeKeys(first.folder);

    expect(first.output.match(/made/g)).toHaveLength(5);
    expect(again.output.match(/kept/g)).toHaveLength(5);
    expect(read(again)).toEqual(before);
    expect(new Set([...before, ...read(makeKeys())]).size).toBe(10);
    // only the owner of the file can read it
    expect(statSync(first.walletSecretFile).mode & 0o777).toBe(0o400);
  });

  it('stop the engine at startup when they are missing or wrong', () => {
    const start = (folder?: string) => {
      if (folder) process.env.TOKEN_KEYS_DIR = folder;
      else delete process.env.TOKEN_KEYS_DIR;
      return () => new TokenKeysService();
    };
    const withAccessKey = (content: string) => {
      const { folder } = makeKeys();
      rmSync(join(folder, 'access.pem'));
      writeFileSync(join(folder, 'access.pem'), content);
      return folder;
    };
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

    expect(start()).toThrow('TOKEN_KEYS_DIR is not set');
    expect(start(mkdtempSync(join(tmpdir(), 'empty-')))).toThrow('Cannot read the key');
    expect(start(withAccessKey('change-me-access'))).toThrow('Cannot read the key');
    expect(start(withAccessKey(rsa.export({ type: 'pkcs8', format: 'pem' }).toString()))).toThrow(
      'must be an EC key',
    );
  });
});

describe('the password of the database', () => {
  const settings = ['DATABASE_PASSWORD', 'DATABASE_PASSWORD_FILE'];
  afterEach(() => settings.forEach((name) => delete process.env[name]));
  const password = () => (databaseOptions() as { password?: string }).password;

  it('is taken from the file, without a file from the setting', () => {
    const { databasePasswordFile } = makeKeys();
    process.env.DATABASE_PASSWORD = 'exchange';
    expect(password()).toBe('exchange');
    process.env.DATABASE_PASSWORD_FILE = databasePasswordFile;
    expect(password()).toBe(readFileSync(databasePasswordFile, 'utf8'));
  });
});

describe('a forged token', () => {
  let database: AuthDatabase;
  let payload: object;
  let real: { accessToken: string; refreshToken: string };

  beforeAll(async () => {
    database = await authDatabase();
    real = await database.auth.register({ email: 'alice@example.com', password: 'password123' });
    // the worst case: the attacker knows the user and an open session
    const { sub, email, sid } = jwt.decode(real.accessToken) as jwt.JwtPayload;
    payload = { sub, email, sid };
  });
  afterAll(() => database.close());

  // through passport, as in the engine; true = let in
  const accepted = (token: string) =>
    new Promise<boolean>((resolve, reject) => {
      const strategy = Object.assign(
        Object.create(new JwtStrategy(database.sessions, database.keys)) as JwtStrategy,
        {
          success: () => resolve(true),
          fail: () => resolve(false),
          error: (err: Error) => (err instanceof UnauthorizedException ? resolve(false) : reject(err)),
        },
      );
      strategy.authenticate({ headers: { authorization: `Bearer ${token}` } } as never, {});
    });

  it('is refused, however it is signed', async () => {
    const { access, refresh } = database.keys;
    const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const signature = real.accessToken.split('.')[2];
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    // the public key used as a secret word. Made by hand, the library refuses to
    const unsigned = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}`;
    const confused = `${unsigned}.${createHmac('sha256', access.publicKey)
      .update(unsigned)
      .digest('base64url')}`;

    expect(await accepted(real.accessToken)).toBe(true);
    expect(await accepted(jwt.sign(payload, access.privateKey, { algorithm: 'ES256' }))).toBe(true);
    expect(await accepted(jwt.sign(payload, 'change-me-access'))).toBe(false);
    expect(await accepted(confused)).toBe(false);
    expect(await accepted(jwt.sign(payload, '', { algorithm: 'none' }))).toBe(false);
    expect(await accepted(jwt.sign(payload, stranger, { algorithm: 'ES256' }))).toBe(false);
    expect(await accepted(jwt.sign(payload, refresh.privateKey, { algorithm: 'ES256' }))).toBe(false);
    expect(await accepted(real.refreshToken)).toBe(false);
    // the text changed, the signature is from the real one
    const changed = `${part({ alg: 'ES256', typ: 'JWT' })}.${part({ ...payload, exp: 4e9 })}`;
    expect(await accepted(`${changed}.${signature}`)).toBe(false);
  });

  it('cannot renew a session', async () => {
    const { auth, keys } = database;
    for (const token of [
      jwt.sign(payload, 'change-me-refresh'),
      jwt.sign(payload, keys.access.privateKey, { algorithm: 'ES256' }),
      real.accessToken,
    ]) {
      await expect(auth.refresh(token)).rejects.toThrow('Увійдіть знову');
    }
    await expect(auth.refresh(real.refreshToken)).resolves.toHaveProperty('accessToken');
  });
});
