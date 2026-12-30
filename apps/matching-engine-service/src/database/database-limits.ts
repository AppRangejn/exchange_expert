import { Socket } from 'net';

const SILENCE_MS = 5_000;

/**
 * Nobody waits for the database forever. Settings of the "pg" library:
 *
 * - statement_timeout: Postgres itself stops a slow query, or one which waits
 *   for a lock;
 * - the timer of the socket: Postgres is frozen and cannot stop anything, so the
 *   connection is closed. Not "query_timeout" of the library: it gives the
 *   connection back with the transaction still open, and the next request would
 *   save an order which was already refused.
 */
export const DATABASE_LIMITS = {
  // for a new connection, or a free one when all are busy
  connectionTimeoutMillis: 5_000,
  statement_timeout: 4_000,
  // An engine which hangs (not crashes) inside a transaction keeps its row
  // lock. After 3 s of silence Postgres closes such a transaction itself. Keep it
  // below statement_timeout: the new owner waits for that lock in a query
  idle_in_transaction_session_timeout: 3_000,
  // an unused connection is silent too: closed normally before the timer
  idleTimeoutMillis: 3_000,
  stream: () => {
    const socket = new Socket();
    return socket.setTimeout(SILENCE_MS, () => socket.destroy());
  },
};
