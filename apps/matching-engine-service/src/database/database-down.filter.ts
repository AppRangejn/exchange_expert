import { ArgumentsHost, Catch, Logger, ServiceUnavailableException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';

const DOWN_CODES = [
  // the server cannot be reached
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ETIMEDOUT',
  // Postgres itself says that it is stopping, has crashed or is still starting
  '57P01',
  '57P02',
  '57P03',
];

export function isDatabaseDown(err: unknown): boolean {
  // typeorm wraps an error which came in the middle of a query
  const cause: unknown = err instanceof QueryFailedError ? err.driverError : err;
  if (!(cause instanceof Error)) return false;
  const { code } = cause as { code?: string };
  // a connection which broke has only a text, no code
  return DOWN_CODES.includes(code ?? '') || cause.message.startsWith('Connection terminated');
}

/**
 * While the database is down the user gets 503 "try again", not 500. An order
 * whose saving was not confirmed does not come here as a database error: it is
 * already 504 "check your orders" (see InstrumentOwnershipService.write).
 */
@Catch()
export class DatabaseDownFilter extends BaseExceptionFilter {
  private readonly log = new Logger(DatabaseDownFilter.name);

  catch(err: unknown, host: ArgumentsHost) {
    if (!isDatabaseDown(err)) return super.catch(err, host);
    // the user does not see the real reason, so it goes to the log
    this.log.warn(`Database is down: ${(err as Error).message}`);
    super.catch(new ServiceUnavailableException('Біржа зараз недоступна, спробуйте ще'), host);
  }
}
