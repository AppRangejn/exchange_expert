import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { AuthService } from '../src/auth/auth.service';
import { User } from '../src/database/entities/user.entity';

// one user kept in memory, enough for the token rules
function fakeUsers() {
  let user: User | null = null;
  const matches = (where: Partial<User>) =>
    !!user && Object.entries(where).every(([key, value]) => user?.[key as keyof User] === value);
  return {
    findOne: async ({ where }: { where: Partial<User> }) => (matches(where) ? { ...user } : null),
    create: (data: Partial<User>) => ({ id: 'user-1', ...data }),
    save: async (data: User) => (user = { ...data }),
    insert: async (data: User) => (user = { ...data }),
    update: async (where: Partial<User>, patch: Partial<User>) => {
      if (!user || !matches(where)) return { affected: 0 };
      user = { ...user, ...patch };
      return { affected: 1 };
    },
  } as unknown as Repository<User>;
}

process.env.JWT_ACCESS_SECRET = 'test-access';
process.env.JWT_REFRESH_SECRET = 'test-refresh';

describe('refresh token', () => {
  const account = { email: 'alice@example.com', password: 'password123' };
  let auth: AuthService;

  beforeEach(() => {
    auth = new AuthService(fakeUsers(), new JwtService());
  });

  it('gives a new pair and kills the old token', async () => {
    const first = await auth.register(account);
    const second = await auth.refresh(first.refreshToken);

    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(auth.refresh(first.refreshToken)).rejects.toThrow('Увійдіть знову');
    await expect(auth.refresh(second.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it('refuses an access token and garbage', async () => {
    const { accessToken } = await auth.register(account);

    await expect(auth.refresh(accessToken)).rejects.toThrow('Увійдіть знову');
    await expect(auth.refresh('not-a-token')).rejects.toThrow('Увійдіть знову');
  });

  it('stops working after logout', async () => {
    const { refreshToken } = await auth.register(account);
    await auth.logout(refreshToken);

    await expect(auth.refresh(refreshToken)).rejects.toThrow('Увійдіть знову');
  });

  it('is not ended by a logout with an older token', async () => {
    const first = await auth.register(account);
    const second = await auth.refresh(first.refreshToken);
    await auth.logout(first.refreshToken);

    await expect(auth.refresh(second.refreshToken)).resolves.toHaveProperty('accessToken');
  });
});
