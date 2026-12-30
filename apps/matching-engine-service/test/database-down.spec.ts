import { ConflictException, Controller, GatewayTimeoutException, Get, Param } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import { QueryFailedError } from 'typeorm';
import { DatabaseDownFilter } from '../src/database/database-down.filter';

const withCode = (code: string) => Object.assign(new Error('db'), { code });
const inQuery = (cause: Error) => new QueryFailedError('select 1', [], cause);

const ERRORS: Record<string, Error> = {
  refused: withCode('ECONNREFUSED'),
  'no-host': withCode('ENOTFOUND'),
  starting: withCode('57P03'),
  stopping: inQuery(withCode('57P01')),
  broken: inQuery(new Error('Connection terminated unexpectedly')),
  'too-slow': inQuery(withCode('57014')),
  'too-silent': inQuery(withCode('25P03')),
  'no-free-connection': new Error('timeout exceeded when trying to connect'),
  bug: new Error('a bug in our code'),
  duplicate: inQuery(withCode('23505')),
  conflict: new ConflictException('taken'),
  unknown: new GatewayTimeoutException('check your orders'),
};

@Controller()
class FailingController {
  @Get(':name')
  fail(@Param('name') name: string) {
    throw ERRORS[name];
  }
}

describe('the database is down', () => {
  it.each([
    ['refused', 503],
    ['no-host', 503],
    ['starting', 503],
    ['stopping', 503],
    ['broken', 503],
    ['too-slow', 503],
    ['too-silent', 503],
    ['no-free-connection', 503],
    // everything else keeps its own status
    ['bug', 500],
    ['duplicate', 500],
    ['conflict', 409],
    ['unknown', 504],
  ])('%s: status %i', async (name, status) => {
    const module = await Test.createTestingModule({ controllers: [FailingController] }).compile();
    const app = module.createNestApplication({ logger: false });
    app.useGlobalFilters(new DatabaseDownFilter(app.get(HttpAdapterHost).httpAdapter));
    await app.listen(0);
    try {
      const { port } = app.getHttpServer().address() as AddressInfo;
      const res = await fetch(`http://localhost:${port}/${name}`);
      expect(res.status).toBe(status);
      if (status === 503) {
        expect((await res.json()).message).toBe('Біржа зараз недоступна, спробуйте ще');
      }
    } finally {
      await app.close();
    }
  });
});
