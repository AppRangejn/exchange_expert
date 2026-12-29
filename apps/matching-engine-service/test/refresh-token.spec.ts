import { randomUUID } from 'crypto';
import { AuthDatabase, authDatabase } from './setup/auth-database';

describe('refresh token', () => {
  let database: AuthDatabase;
  let account: { email: string; password: string };

  beforeAll(async () => {
    database = await authDatabase();
  });
  afterAll(() => database.close());
  beforeEach(() => {
    account = { email: `${randomUUID()}@example.com`, password: 'password123' };
  });

  it('gives a new pair and kills the old token', async () => {
    const { auth } = database;
    const first = await auth.register(account);
    const second = await auth.refresh(first.refreshToken);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(auth.refresh(first.refreshToken)).rejects.toThrow('Увійдіть знову');
    // at the same moment it can be a second tab, so the session stays
    await expect(auth.refresh(second.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it('refuses an access token and garbage', async () => {
    const { auth } = database;
    const { accessToken } = await auth.register(account);

    await expect(auth.refresh(accessToken)).rejects.toThrow('Увійдіть знову');
    await expect(auth.refresh('not-a-token')).rejects.toThrow('Увійдіть знову');
  });

  it('stops working after logout, also after a logout with an older token', async () => {
    const { auth } = database;
    const first = await auth.register(account);
    const second = await auth.refresh(first.refreshToken);
    await auth.logout(first.refreshToken);

    await expect(auth.refresh(second.refreshToken)).rejects.toThrow('Увійдіть знову');
  });

  it('is exchanged once when two ask at the same moment', async () => {
    const { auth } = database;
    const { refreshToken } = await auth.register(account);
    const answers = await Promise.allSettled(
      Array.from({ length: 10 }, () => auth.refresh(refreshToken)),
    );

    const won = answers.filter(({ status }) => status === 'fulfilled');
    expect(won).toHaveLength(1);
    // and the losers did not end the session of the winner
    const [{ value }] = won as PromiseFulfilledResult<{ refreshToken: string }>[];
    await expect(auth.refresh(value.refreshToken)).resolves.toHaveProperty('accessToken');
  });
});
