import { ArgumentMetadata, ConflictException, ValidationPipe } from '@nestjs/common';
import { LoginDto } from '../src/auth/dto/login.dto';
import { RegisterDto } from '../src/auth/dto/register.dto';
import { authDatabase } from './setup/auth-database';

// the same settings as in main.ts
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const check = (metatype: ArgumentMetadata['metatype'], body: object) =>
  pipe.transform(body, { type: 'body', metatype });

describe('registration', () => {
  const account = { email: 'alice@example.com', password: 'password123' };

  it('gives 409, not 500, when two register the same email at once', async () => {
    const { auth, close } = await authDatabase();
    const [first, second] = await Promise.allSettled([
      auth.register(account),
      auth.register(account),
    ]);
    await close();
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
});
