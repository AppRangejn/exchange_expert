import { ArgumentMetadata, ConflictException, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { QueryFailedError, Repository } from 'typeorm';
import { AuthService } from '../src/auth/auth.service';
import { LoginDto } from '../src/auth/dto/login.dto';
import { RegisterDto } from '../src/auth/dto/register.dto';
import { User } from '../src/database/entities/user.entity';

// the same settings as in main.ts
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const check = (metatype: ArgumentMetadata['metatype'], body: object) =>
  pipe.transform(body, { type: 'body', metatype });

// behaves like the unique index on the email
function fakeUsers() {
  const emails = new Set<string>();
  const insert = jest.fn(async (user: User) => {
    if (emails.has(user.email)) {
      throw new QueryFailedError('insert', [], Object.assign(new Error(), { code: '23505' }));
    }
    emails.add(user.email);
  });
  return { insert, create: (data: Partial<User>) => ({ ...data }) };
}

describe('registration', () => {
  const account = { email: 'alice@example.com', password: 'password123' };

  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = 'test-access';
    process.env.JWT_REFRESH_SECRET = 'test-refresh';
  });

  it('gives 409, not 500, when two register the same email at once', async () => {
    const auth = new AuthService(fakeUsers() as unknown as Repository<User>, new JwtService());
    const [first, second] = await Promise.allSettled([
      auth.register(account),
      auth.register(account),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual(['fulfilled', 'rejected']);
    const failed = [first, second].find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ConflictException);
  });

  it('treats capital letters and spaces in an email as the same email', async () => {
    const body = { email: '  Alice@Example.COM ', password: 'password123' };
    expect((await check(RegisterDto, body)).email).toBe('alice@example.com');
    expect((await check(LoginDto, body)).email).toBe('alice@example.com');
  });

  it('refuses a password which bcrypt would cut', async () => {
    const email = 'alice@example.com';
    await expect(check(RegisterDto, { email, password: 'a'.repeat(73) })).rejects.toThrow();
    await expect(check(RegisterDto, { email, password: 'ї'.repeat(37) })).rejects.toThrow();
    await expect(check(RegisterDto, { email, password: 'a'.repeat(72) })).resolves.toBeDefined();
  });

  it('does not start without a token secret', () => {
    delete process.env.JWT_REFRESH_SECRET;
    expect(() => new AuthService({} as Repository<User>, new JwtService())).toThrow(
      'JWT_REFRESH_SECRET is not set',
    );
  });
});
