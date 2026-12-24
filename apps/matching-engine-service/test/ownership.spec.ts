import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { createServer } from 'http';
import { AddressInfo } from 'net';
import { DataSource } from 'typeorm';
import { InstrumentOwnershipService } from '../src/locks/instrument-ownership.service';
import { NotOwnerException } from '../src/locks/not-owner.exception';
import { RedisLockService } from '../src/locks/redis-lock.service';
import { runOnOwner } from '../src/orders/owner-forwarder';

// fake redis (one shared key) and fake db (one shared epoch row)
function createCluster() {
  let holder: string | null = null;
  const row = { instrument: 'ABC', epoch: 0 };

  const lock = {
    acquire: async (_: string, id: string) => (holder ? false : ((holder = id), true)),
    get: async () => holder,
    release: async (_: string, id: string) => {
      if (holder === id) holder = null;
    },
    keepAlive: () => () => undefined,
  };
  const repo = {
    createQueryBuilder: () => ({
      insert: () => ({ values: () => ({ orIgnore: () => ({ execute: async () => undefined }) }) }),
    }),
    findOne: async () => ({ ...row }),
    findOneOrFail: async () => ({ ...row }),
    save: async (next: typeof row) => Object.assign(row, next),
  };
  const dataSource = {
    transaction: (work: (manager: unknown) => unknown) => work({ getRepository: () => repo }),
  };

  const server = () =>
    new InstrumentOwnershipService(
      lock as unknown as RedisLockService,
      dataSource as unknown as DataSource,
    );
  // what happens when a key expires while its owner is frozen
  const expireKey = () => (holder = null);

  return { server, expireKey };
}

const loadNothing = async () => undefined;

describe('instrument ownership', () => {
  it('lets only one server own an instrument', async () => {
    const { server } = createCluster();
    await server().claim('ABC', loadNothing);

    await expect(server().claim('ABC', loadNothing)).rejects.toBeInstanceOf(NotOwnerException);
  });

  it('does not let an old owner write after a takeover', async () => {
    const { server, expireKey } = createCluster();
    const oldOwner = server();
    await oldOwner.claim('ABC', loadNothing);
    expireKey();
    await server().claim('ABC', loadNothing);
    const work = jest.fn();

    await expect(oldOwner.write('ABC', work)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(work).not.toHaveBeenCalled();
  });

  it('gives the key back if the book cannot be loaded', async () => {
    const { server } = createCluster();
    const broken = async () => {
      throw new Error('db is down');
    };
    await expect(server().claim('ABC', broken)).rejects.toThrow('db is down');

    await expect(server().claim('ABC', loadNothing)).resolves.toBeUndefined();
  });

  it('takes no instrument while stopping', async () => {
    const { server } = createCluster();
    const stopping = server();
    await stopping.onModuleDestroy();

    await expect(stopping.claim('ABC', loadNothing)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(server().claim('ABC', loadNothing)).resolves.toBeUndefined();
  });

  it('gives back an instrument which was still loading when the stop began', async () => {
    const { server } = createCluster();
    const stopping = server();
    let loaded: () => void = () => undefined;
    const claim = stopping.claim('ABC', () => new Promise<void>((resolve) => (loaded = resolve)));
    claim.catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve)); // the book is loading now

    const stopped = stopping.onModuleDestroy();
    loaded();
    await stopped;

    await expect(claim).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(server().claim('ABC', loadNothing)).resolves.toBeUndefined();
  });

  it('never forwards a request twice', async () => {
    const request = { method: 'GET', originalUrl: '/', headers: { 'x-engine-forwarded': '1' } };
    const notMine = async () => {
      throw new NotOwnerException('http://other');
    };

    await expect(runOnOwner(request, notMine)).rejects.toBeInstanceOf(NotOwnerException);
  });

  it('does not say "try again" if the owner got the request and then died', async () => {
    const owner = createServer((req) => req.socket.destroy());
    await new Promise<void>((resolve) => owner.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(owner.address() as AddressInfo).port}`;
    const notMine = async () => {
      throw new NotOwnerException(url);
    };
    const request = { method: 'POST', originalUrl: '/orders', headers: {}, body: {} };

    await expect(runOnOwner(request, notMine)).rejects.toBeInstanceOf(GatewayTimeoutException);
    owner.close();
  });
});
