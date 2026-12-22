'use client';

import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';

interface Level {
  price: string;
  quantity: string;
}

interface BookState {
  seq: number;
  bids: Level[];
  asks: Level[];
}

const INSTRUMENT = 'ABC';

export default function OrderBookPage() {
  const [book, setBook] = useState<BookState>({ seq: 0, bids: [], asks: [] });
  const [status, setStatus] = useState<'connecting' | 'live' | 'stale' | 'reconnecting'>(
    'connecting',
  );

  useEffect(() => {
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
    const socket: Socket = io(wsUrl, { transports: ['websocket'] });

    // number of the last applied update, null while waiting for a full snapshot
    let lastSeq: number | null = null;

    socket.on('connect', () => {
      socket.emit('subscribe', INSTRUMENT);
    });
    // always accepted: after a server restart the numbering starts over
    socket.on('snapshot', (data: BookState) => {
      lastSeq = data.seq;
      setBook(data);
      setStatus('live');
    });
    socket.on('book', (data: BookState) => {
      if (lastSeq === null || data.seq <= lastSeq) return; // old or not needed yet
      if (data.seq !== lastSeq + 1) {
        // we missed something: ask for the full book again
        lastSeq = null;
        setStatus('stale');
        socket.emit('subscribe', INSTRUMENT);
        return;
      }
      lastSeq = data.seq;
      setBook(data);
    });
    socket.on('disconnect', () => {
      lastSeq = null;
      setStatus('reconnecting');
    });
    // the server may be unable to answer (owner is changing): ask again
    const retry = setInterval(() => {
      if (socket.connected && lastSeq === null) socket.emit('subscribe', INSTRUMENT);
    }, 2000);

    return () => {
      clearInterval(retry);
      socket.disconnect();
    };
  }, []);

  return (
    <main style={{ maxWidth: 480, margin: '60px auto' }}>
      <h1>Order Book — {INSTRUMENT}</h1>
      <p>Статус з&apos;єднання: {status}</p>
      <div style={{ display: 'flex', gap: 32 }}>
        <div>
          <h3>Bids</h3>
          <ul>
            {book.bids.map((l, i) => (
              <li key={i}>
                {l.price} × {l.quantity}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Asks</h3>
          <ul>
            {book.asks.map((l, i) => (
              <li key={i}>
                {l.price} × {l.quantity}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </main>
  );
}
