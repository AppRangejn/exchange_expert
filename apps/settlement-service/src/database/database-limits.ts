import { Socket } from 'net';

// the check of all money reads the whole history, see reconciliation.service.ts
export const RECONCILIATION_MS = 60_000;

/**
 * Nobody waits for the database forever. Settings of the "pg" library, explained
 * in the engine (database-limits.ts). The timer of the socket is longer here: it
 * cannot tell a frozen Postgres from a long check.
 */
export const DATABASE_LIMITS = {
  connectionTimeoutMillis: 5_000,
  statement_timeout: 4_000,
  idle_in_transaction_session_timeout: 3_000,
  stream: () => {
    const socket = new Socket();
    return socket.setTimeout(RECONCILIATION_MS + 5_000, () => socket.destroy());
  },
};
