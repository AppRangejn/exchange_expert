import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { Repository } from 'typeorm';
import { AuthService } from '../src/auth/auth.service';
import { User } from '../src/database/entities/user.entity';

// the real bcrypt, only the calls are watched
jest.mock('bcrypt', () => {
  const real = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  return { ...real, compare: jest.fn(real.compare) };
});

const PASSWORD = 'password123';

describe('login with a wrong password', () => {
  let auth: AuthService;

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
    const saved: User[] = [];
    const users = {
      create: (data: Partial<User>) => ({ ...data }),
      insert: async (user: User) => saved.push(user),
      save: async (user: User) => user,
      findOne: async ({ where }: { where: { email: string } }) =>
        saved.find(({ email }) => email === where.email) ?? null,
    };
    auth = new AuthService(users as unknown as Repository<User>, new JwtService());
    await auth.register({ email: 'alice@example.com', password: PASSWORD });
  });
  beforeEach(() => jest.mocked(bcrypt.compare).mockClear());

  // Counted, not timed: a clock would make the test depend on the computer. The
  // time of bcrypt depends only on the number of rounds inside the hash
  it('does the same slow work for a registered and an unknown email', async () => {
    const answers: unknown[] = [];
    for (const email of ['alice@example.com', 'nobody@example.com']) {
      answers.push(await auth.login({ email, password: 'wrong-one' }).catch((err) => err));
    }

    const rounds = jest.mocked(bcrypt.compare).mock.calls.map(([, hash]) => bcrypt.getRounds(hash));
    expect(rounds).toEqual([10, 10]);
    expect(answers[0]).toMatchObject({ status: 401 });
    expect(answers[1]).toEqual(answers[0]);
  });

  it('still lets in only a registered user', async () => {
    await expect(auth.login({ email: 'alice@example.com', password: PASSWORD })).resolves.toEqual({
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
    });
    await expect(auth.login({ email: 'nobody@example.com', password: PASSWORD })).rejects.toThrow(
      'Невірний email або пароль',
    );
  });
});
