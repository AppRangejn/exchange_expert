import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { applyChanges } from '@/lib/orderbook/apply-changes';
import { mergeTrades } from '@/lib/orderbook/merge-trades';
import type { BookDelta, BookState, Trade } from '@/lib/orderbook/types';

export type ConnectionStatus = 'connecting' | 'live' | 'stale' | 'reconnecting';

// the live book and trades of one instrument over its own connection
export function useLiveBook(instrument: string) {
  // null = still loading
  const [book, setBook] = useState<BookState | null>(null);
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');

  useEffect(() => {
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
    const socket: Socket = io(wsUrl, { transports: ['websocket'] });

    // the book as it is on the screen, null while waiting for a full one
    let current: BookState | null = null;

    function show(next: BookState) {
      current = next;
      setBook(next);
      setStatus('live');
    }

    // we missed something: ask for the full book again
    function resync() {
      current = null;
      setStatus('stale');
      socket.emit('subscribe', instrument);
    }

    socket.on('connect', () => {
      setError(null);
      socket.emit('subscribe', instrument);
    });
    // always accepted: after a server restart the numbering starts over
    socket.on('snapshot', show);
    // a full book sent to everybody: fine if it is newer than ours
    socket.on('book', (data: BookState) => {
      if (current && data.seq > current.seq) show(data);
    });
    socket.on('delta', (data: BookDelta) => {
      if (!current || data.seq <= current.seq) return; // old or not needed yet
      // changes fit only the book they were counted from
      if (data.prevSeq !== current.seq) return resync();
      show({
        seq: data.seq,
        bids: applyChanges(current.bids, data.bids, 'buy'),
        asks: applyChanges(current.asks, data.asks, 'sell'),
      });
    });
    // the newest number, repeated: are we behind?
    socket.on('head', (seq: number) => {
      if (current && seq > current.seq) resync();
    });
    socket.on('trades', (data: Trade[]) => setTrades((old) => mergeTrades(old, data)));
    socket.on('trade', (data: Trade) => setTrades((old) => mergeTrades(old, [data])));
    socket.on('connect_error', () => {
      setStatus('reconnecting');
      setError('Немає зв’язку з сервером, пробуємо ще');
    });
    socket.on('disconnect', () => {
      current = null;
      setStatus('reconnecting');
    });
    // the server may be unable to answer (owner is changing): ask again
    const retry = setInterval(() => {
      if (socket.connected && current === null) socket.emit('subscribe', instrument);
    }, 2000);

    return () => {
      clearInterval(retry);
      socket.disconnect();
    };
  }, [instrument]);

  return { book, trades, status, error };
}
