import { Controller, Get, Module, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { noStore } from '../src/config/security-headers';

@Controller('wallet')
class WalletController {
  @Get()
  read() {
    return [];
  }

  @Get('error')
  fail() {
    throw new NotFoundException();
  }
}

@Module({ controllers: [WalletController] })
class TestModule {}

it('nobody may keep a copy of an answer, also of an error', async () => {
  const app = await NestFactory.create(TestModule, { logger: false });
  app.use(noStore);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();

  const answers = await Promise.all(
    ['/wallet', '/wallet/error', '/unknown'].map((path) => fetch(`${url}${path}`)),
  );
  await app.close();

  expect(answers.map((res) => [res.status, res.headers.get('cache-control')])).toEqual([
    [200, 'no-store'],
    [404, 'no-store'],
    [404, 'no-store'],
  ]);
});
